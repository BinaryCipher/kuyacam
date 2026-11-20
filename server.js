/**
 * Kuya Cam · Local Standalone Server
 * 
 * Powered by pbbcollab.live:
 * - Dynamic session handshake with https://www.pbbcollab.live/api/streams/session
 * - Transparent zero-CORS MPD proxy & segment relay
 * - Localhost web server for 24/7 uninterrupted multi-cam surveillance
 * - Zero external npm dependencies!
 * 
 * Usage:
 *   node server.js
 * 
 * Open in browser:
 *   http://localhost:3000
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;
const UPSTREAM_ORIGIN = 'https://www.pbbcollab.live';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.mpd': 'application/dash+xml; charset=utf-8'
};

const ALIAS_MAP = {
  '1': 'all', 'cam1': 'all', 'cam-1': 'all', 'all': 'all',
  '2': 'din', 'cam2': 'din', 'cam-2': 'din', 'din': 'din', 'dining': 'din',
  '3': 'ext', 'cam3': 'ext', 'cam-3': 'ext', 'ext': 'ext',
  '4': 'main', 'cam4': 'main', 'cam-4': 'main', 'main': 'main'
};

// In-memory cache for live camera sessions
const sessionCache = {
  s1: { streams: {}, expiresAt: 0, fetching: null },
  s2: { streams: {}, expiresAt: 0, fetching: null }
};

function buildRandomizedSessionPayload(serverKey = 's1') {
  const randBytes = crypto.randomBytes(13);
  let k = '';
  for (let i = 0; i < 12; i++) k += randBytes[i].toString(16).padStart(2, '0');
  const modeBit = (serverKey === 's2') ? 1 : 0;
  const tagByte = (randBytes[12] & 0xfe) | (modeBit ^ (randBytes[0] & 1));
  const tVal = (Date.now() & 0xffff).toString(16).padStart(4, '0');
  const raw = tagByte.toString(16).padStart(2, '0') + ':' + k.slice(0, 8) + ':' + tVal;
  let xored = '';
  for (let i = 0; i < raw.length; i++) {
    xored += String.fromCharCode(raw.charCodeAt(i) ^ k.charCodeAt(i % k.length) ^ 0x3C);
  }
  return JSON.stringify({ k, v: Buffer.from(xored, 'latin1').toString('base64') });
}

function decodeSessionToken(tokenB64, nonce) {
  const binary = Buffer.from(tokenB64, 'base64').toString('latin1');
  let raw = '';
  for (let i = 0; i < binary.length; i++) {
    raw += String.fromCharCode(binary.charCodeAt(i) ^ 0x5A ^ nonce.charCodeAt(i % nonce.length));
  }
  const parts = raw.split(':');
  return { kid: parts[0] || '', key: parts[1] || '' };
}

async function getLiveSession(serverKey = 's1') {
  const srv = (serverKey === 's2') ? 's2' : 's1';
  const entry = sessionCache[srv];

  if (entry.expiresAt > Date.now() + 60000 && Object.keys(entry.streams).length > 0) {
    return entry.streams;
  }

  if (entry.fetching) {
    return entry.fetching;
  }

  entry.fetching = (async () => {
    try {
      const payload = buildRandomizedSessionPayload(srv);
      const res = await fetch(`${UPSTREAM_ORIGIN}/api/streams/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PBB-Client': 'v3',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        },
        body: payload
      });

      if (!res.ok) {
        throw new Error(`Session handshake error HTTP ${res.status}`);
      }

      const data = await res.json();
      const nonce = data.nonce || '';
      const mapped = {};

      for (const [camKey, desc] of Object.entries(data.streams || {})) {
        const creds = decodeSessionToken(desc.token || '', nonce);
        const endpoint = desc.endpoint || '';
        // Extract token from endpoint: e.g. /stream/{token}/manifest.mpd
        const tokenMatch = endpoint.match(/\/stream\/([^/]+)/);
        const token = tokenMatch ? tokenMatch[1] : '';

        mapped[camKey] = {
          alias: camKey,
          endpoint: endpoint,
          token: token,
          kid: creds.kid,
          key: creds.key
        };
      }

      const ttlSec = Number(data.expiresInSec) || 3600;
      entry.streams = mapped;
      entry.expiresAt = Date.now() + (ttlSec * 1000) - 30000;
      return mapped;
    } finally {
      entry.fetching = null;
    }
  })();

  return entry.fetching;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
}

/**
 * Handle MPD Manifest Requests:
 * /manifest/:alias.mpd?srv=s1..s4
 */
async function handleManifest(req, res, parsedUrl) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const query = parsedUrl.query;
  let rawId = query.id || query.stream || '';
  if (!rawId) {
    const match = parsedUrl.pathname.match(/^\/manifest\/([^/.]+)/);
    if (match) rawId = match[1];
  }
  const alias = ALIAS_MAP[String(rawId).toLowerCase()] || 'all';
  const srv = String(query.srv || query.server || 's1').toLowerCase() === 's2' ? 's2' : 's1';

  try {
    const streams = await getLiveSession(srv);
    const cam = streams[alias] || streams['all'];

    if (!cam || !cam.endpoint) {
      throw new Error(`No live endpoint found for camera [${alias}]`);
    }

    const upstreamUrl = `${UPSTREAM_ORIGIN}${cam.endpoint}`;
    const mpdRes = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': `${UPSTREAM_ORIGIN}/`
      }
    });

    if (!mpdRes.ok) {
      throw new Error(`Upstream MPD returned HTTP ${mpdRes.status}`);
    }

    let xml = await mpdRes.text();

    // Rewrite relative or absolute chunk URLs to our local chunk route
    // e.g. media="manifest_1080p_$Number$.mp4" -> media="/stream/{alias}/manifest_1080p_$Number$.mp4"
    xml = xml.replace(/media="(?:\/stream\/[^/]+\/)?([^"]+)"/g, `media="/stream/${alias}/$1"`);
    xml = xml.replace(/initialization="(?:\/stream\/[^/]+\/)?([^"]+)"/g, `initialization="/stream/${alias}/$1"`);

    res.writeHead(200, {
      'Content-Type': 'application/dash+xml; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    res.end(xml);
  } catch (err) {
    console.error(`[manifest] Error for ${alias} (${srv}):`, err.message);
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Manifest proxy error', message: err.message }));
  }
}

/**
 * Handle Live Media Chunks (.mp4 video and audio segments):
 * /stream/:alias/:filename
 */
async function handleChunk(req, res, parsedUrl) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parts = parsedUrl.pathname.replace(/^\/stream\//, '').split('/');
  const alias = ALIAS_MAP[parts[0]] || parts[0];
  const filename = parts.slice(1).join('/');

  if (!alias || !filename) {
    res.writeHead(400);
    res.end('Invalid chunk path');
    return;
  }

  try {
    // Get live token from cache
    const streams = await getLiveSession('s1');
    const cam = streams[alias] || streams['all'];
    const token = cam ? cam.token : alias;

    const upstreamUrl = `${UPSTREAM_ORIGIN}/stream/${token}/${filename}`;

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Referer': `${UPSTREAM_ORIGIN}/`
    };
    if (req.headers.range) {
      headers.range = req.headers.range;
    }

    const upstreamRes = await fetch(upstreamUrl, { headers });

    const resHeaders = {};
    setCorsHeaders({ setHeader: (k, v) => { resHeaders[k] = v; } });

    resHeaders['Content-Type'] = upstreamRes.headers.get('content-type') || 'video/mp4';
    if (upstreamRes.headers.get('content-length')) {
      resHeaders['Content-Length'] = upstreamRes.headers.get('content-length');
    }
    if (upstreamRes.headers.get('content-range')) {
      resHeaders['Content-Range'] = upstreamRes.headers.get('content-range');
    }
    if (upstreamRes.headers.get('accept-ranges')) {
      resHeaders['Accept-Ranges'] = upstreamRes.headers.get('accept-ranges');
    }
    resHeaders['Cache-Control'] = 'public, max-age=31536000, immutable';

    res.writeHead(upstreamRes.status, resHeaders);

    const reader = upstreamRes.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    console.error(`[chunk] Error relaying ${alias}/${filename}:`, err.message);
    if (!res.headersSent) {
      res.writeHead(502);
      res.end('Chunk relay error');
    }
  }
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  let pathname = decodeURIComponent(parsedUrl.pathname).replace(/\/+/g, '/');

  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. Time Sync
  if (pathname === '/api/time') {
    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end(new Date().toISOString());
    return;
  }

  // 2. Streams Config Endpoint (/api/streams)
  if (pathname === '/api/streams') {
    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      success: true,
      protected: false,
      cams: [
        {
          id: "cam-1", index: 0, number: "01", name: "ALL ACCESS", description: "Activity Area & Rooms",
          alias: "all", url: "/manifest/all.mpd",
          kid: "b75e0a8315d0499b834c00a3d5b91935", key: "39876c3c4f32a11dee56078febbb67dd"
        },
        {
          id: "cam-2", index: 1, number: "02", name: "DINING AREA", description: "Kitchen & Living Room",
          alias: "din", url: "/manifest/din.mpd",
          kid: "ea6588d030c94ca89925ac0c49974430", key: "3e6de4afee1eff8e14f9506b76ac9ee6"
        },
        {
          id: "cam-3", index: 2, number: "03", name: "EXTERNAL DEN", description: "Garden, Pool & Outdoor",
          alias: "ext", url: "/manifest/ext.mpd",
          kid: "b750a40736a24e60b5a4f256208b92c5", key: "af07292597f692726dcac2bd297ddf8e"
        },
        {
          id: "cam-4", index: 3, number: "04", name: "MAIN LIVE", description: "24/7 House Broadcast",
          alias: "main", url: "/manifest/main.mpd",
          kid: "1044e7ece2d741bcafe80d8613da104f", key: "f5e17f169ff05ea40c5d3f065f523942"
        }
      ]
    }));
    return;
  }

  // 3. Manifest Route: /manifest/*.mpd or /api/manifest
  if (pathname.startsWith('/manifest/') || pathname === '/api/manifest') {
    handleManifest(req, res, parsedUrl);
    return;
  }

  // 4. Live Stream Chunk Route: /stream/:alias/:filename
  if (pathname.startsWith('/stream/')) {
    handleChunk(req, res, parsedUrl);
    return;
  }

  // 5. Static Files Serving
  let filePath = path.join(ROOT_DIR, pathname === '/' ? 'index.html' : pathname);

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end('Access Denied');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log('='.repeat(55));
  console.log(` 🟡 Kuya Cam Local Server is RUNNING!`);
  console.log(` 🌐 Open in your browser: http://localhost:${PORT}`);
  console.log(` 🎥 Live MPD Source: https://www.pbbcollab.live`);
  console.log('='.repeat(55));
});
