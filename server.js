/**
 * Kuya Cam · Local Standalone Server
 * 
 * Powered by Direct-from-Akamai Stream Provider (provider.js):
 * - Direct Akamai CDN live chunk streaming (absp-live.akamaized.net)
 * - Zero 3rd-party chunk rate limits or maintenance pauses
 * - Clean MPEG-DASH manifest proxy with sanitized CORS
 * - Full ClearKey DRM (KID:KEY) support for all 4 cameras
 * - Zero external npm dependencies!
 * 
 * Usage:
 *   node server.js
 * 
 * Open in browser:
 *   http://localhost:3000
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const provider = require('./provider');

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;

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
  const alias = provider.normalizeAlias(rawId);
  const srv = provider.normalizeServer(query.srv || query.server || 's1');
  const maxQuality = query.q || query.quality || null;
  const noAudio = query.audio === '0' || query.noaudio === '1';

  try {
    const xml = await provider.getManifest(alias, srv, maxQuality, noAudio);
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
 * /stream/:alias/:filename (Fetched directly from Akamai CDN)
 */
async function handleChunk(req, res, parsedUrl) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parts = parsedUrl.pathname.replace(/^\/stream\//, '').split('/');
  const alias = provider.normalizeAlias(parts[0]);
  const filename = parts.slice(1).join('/');

  if (!alias || !filename) {
    res.writeHead(400);
    res.end('Invalid chunk path');
    return;
  }

  try {
    const chunk = await provider.getChunk(alias, filename, req.headers.range);

    const resHeaders = Object.assign({}, chunk.headers);
    setCorsHeaders({ setHeader: (k, v) => { resHeaders[k] = v; } });

    res.writeHead(chunk.status, resHeaders);

    if (chunk.buffer) {
      res.end(chunk.buffer);
    } else if (chunk.stream) {
      chunk.stream.pipe(res);
      req.on('close', () => {
        if (!res.writableEnded && chunk.stream.destroy) {
          chunk.stream.destroy();
        }
      });
    } else {
      res.end();
    }
  } catch (err) {
    console.error(`[chunk] Error relaying ${alias}/${filename}:`, err.message);
    if (!res.headersSent) {
      const is404 = err.message && err.message.includes('404');
      res.writeHead(is404 ? 404 : 502, { 'Content-Type': 'text/plain' });
      res.end();
    }
  }
}

/**
 * Token admin helpers (Phase 2 – 4)
 * Mutating token routes are restricted to loopback clients unless KUYACAM_TOKEN_ADMIN_LAN=1.
 */
function isLoopback(req) {
  const ip = (req.socket && req.socket.remoteAddress) || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function canAdminTokens(req) {
  return isLoopback(req) || process.env.KUYACAM_TOKEN_ADMIN_LAN === '1';
}

function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj, null, 2));
}

async function handleTokens(req, res, pathname) {
  const tm = provider.tokens;

  // GET /api/tokens -> expiry status for every channel (read-only, safe for LAN)
  if (pathname === '/api/tokens' && req.method === 'GET') {
    return sendJson(res, 200, { success: true, now: new Date().toISOString(), canEdit: canAdminTokens(req), tokens: tm.statusAll() });
  }

  if (req.method !== 'POST') return sendJson(res, 405, { success: false, error: 'Method not allowed' });
  if (!canAdminTokens(req)) return sendJson(res, 403, { success: false, error: 'Token updates are only allowed from this computer (localhost)' });

  let body;
  try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { success: false, error: e.message }); }

  // POST /api/tokens/parse -> preview what a pasted command contains (no changes)
  if (pathname === '/api/tokens/parse') {
    try {
      const p = tm.parse(body.input, body.alias || null);
      return sendJson(res, 200, {
        success: true, alias: p.alias, detected: p.detected,
        expiresAt: p.expiresAt ? new Date(p.expiresAt).toISOString() : null,
        hasKey: !!(p.kid && p.key), kid: p.kid, hasUserAgent: !!p.userAgent
      });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // POST /api/tokens -> parse + validate against Akamai + persist + hot-swap
  if (pathname === '/api/tokens') {
    try {
      const applyAll = body.applyAll === true || body.alias === '*';
      const alias = (!applyAll && body.alias) ? provider.normalizeAlias(body.alias) : null;
      const r = await tm.apply(body.input, { alias, applyAll, force: !!body.force, source: 'manual' });
      const targetLabel = r.applyAll ? `ALL (${r.updatedAliases.join(',')})` : r.alias;
      console.log(`[tokens] Updated ${targetLabel} token via UI, valid until ${new Date(r.entry.expiresAt).toISOString()}`);
      return sendJson(res, 200, {
        success: true,
        alias: r.alias,
        applyAll: r.applyAll,
        updatedAliases: r.updatedAliases,
        keyChanged: r.keyChanged,
        keyAlias: r.keyAlias,
        validation: r.validation,
        token: tm.statusOf(r.alias),
        tokens: tm.statusAll()
      });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message, validation: e.validation || null });
    }
  }

  // POST /api/tokens/refresh -> Phase 4 manual trigger of auto-refresh
  if (pathname === '/api/tokens/refresh') {
    const alias = body.alias ? provider.normalizeAlias(body.alias) : null;
    const results = alias ? [await tm.autoRefresh(alias, { force: true })] : await tm.autoRefreshAll({ force: true });
    return sendJson(res, 200, { success: true, results, tokens: tm.statusAll() });
  }

  return sendJson(res, 404, { success: false, error: 'Unknown token route' });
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

  // 1b. Token Manager (/api/tokens, /api/tokens/parse, /api/tokens/refresh)
  if (pathname === '/api/tokens' || pathname.startsWith('/api/tokens/')) {
    handleTokens(req, res, pathname).catch(e => sendJson(res, 500, { success: false, error: e.message }));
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
          alias: "all", url: "/manifest/all.mpd", status: "LIVE",
          kid: "b75e0a8315d0499b834c00a3d5b91935", key: "39876c3c4f32a11dee56078febbb67dd"
        },
        {
          id: "cam-2", index: 1, number: "02", name: "DINING AREA", description: "Kitchen & Living Room",
          alias: "din", url: "/manifest/din.mpd", status: "INACTIVE",
          kid: "ea6588d030c94ca89925ac0c49974430", key: "3e6de4afee1eff8e14f9506b76ac9ee6"
        },
        {
          id: "cam-3", index: 2, number: "03", name: "EXTERNAL DEN", description: "Garden, Pool & Outdoor",
          alias: "ext", url: "/manifest/ext.mpd", status: "LIVE",
          kid: "b750a40736a24e60b5a4f256208b92c5", key: "af07292597f692726dcac2bd297ddf8e"
        },
        {
          id: "cam-4", index: 3, number: "04", name: "MAIN LIVE", description: "24/7 House Broadcast",
          alias: "main", url: "/manifest/main.mpd", status: "LIVE",
          kid: "1044e7ece2d741bcafe80d8613da104f", key: "f5e17f169ff05ea40c5d3f065f523942"
        },
        {
          id: "cam-5", index: 4, number: "05", name: "ALL ACCESS 3.0", description: "All Access 3.0 Stream",
          alias: "all30", url: "/manifest/all30.mpd", status: "LIVE",
          kid: "b75e0a8315d0499b834c00a3d5b91935", key: "39876c3c4f32a11dee56078febbb67dd"
        },
        {
          id: "cam-6", index: 5, number: "06", name: "HOUSE TALK", description: "PBB House Talk Live",
          alias: "talk", url: "/manifest/talk.mpd", status: "LIVE",
          kid: "b75e0a8315d0499b834c00a3d5b91935", key: "39876c3c4f32a11dee56078febbb67dd"
        }
      ]
    }));
    return;
  }

  // 3. Cam Names & Live Health Status Endpoint (/api/status, /status, /api/cams)
  if (pathname === '/api/status' || pathname === '/status' || pathname === '/api/cams') {
    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });

    const cams = [
      {
        number: "01",
        id: "cam-1",
        name: "ALL ACCESS",
        alias: "all",
        status: (provider.tokenStore.all && Date.now() < provider.tokenStore.all.expiresAt) ? "LIVE" : "TOKEN_EXPIRED",
        manifestUrl: "/manifest/all.mpd",
        description: "Activity Area & Rooms",
        tokenExpiresAt: provider.tokenStore.all ? new Date(provider.tokenStore.all.expiresAt).toISOString() : null
      },
      {
        number: "02",
        id: "cam-2",
        name: "DINING AREA",
        alias: "din",
        status: "INACTIVE",
        manifestUrl: "/manifest/din.mpd",
        description: "Kitchen & Living Room",
        note: "Upstream broadcast on Akamai currently inactive/ended"
      },
      {
        number: "03",
        id: "cam-3",
        name: "EXTERNAL DEN",
        alias: "ext",
        status: (provider.tokenStore.ext && Date.now() < provider.tokenStore.ext.expiresAt) ? "LIVE" : "TOKEN_EXPIRED",
        manifestUrl: "/manifest/ext.mpd",
        description: "Garden, Pool & Outdoor",
        tokenExpiresAt: provider.tokenStore.ext ? new Date(provider.tokenStore.ext.expiresAt).toISOString() : null
      },
      {
        number: "04",
        id: "cam-4",
        name: "MAIN LIVE",
        alias: "main",
        status: (provider.tokenStore.main && Date.now() < provider.tokenStore.main.expiresAt) ? "LIVE" : "TOKEN_EXPIRED",
        manifestUrl: "/manifest/main.mpd",
        description: "24/7 House Broadcast",
        tokenExpiresAt: provider.tokenStore.main ? new Date(provider.tokenStore.main.expiresAt).toISOString() : null
      },
      {
        number: "05",
        id: "cam-5",
        name: "ALL ACCESS 3.0",
        alias: "all30",
        status: (provider.tokenStore.all30 && Date.now() < provider.tokenStore.all30.expiresAt) ? "LIVE" : "TOKEN_EXPIRED",
        manifestUrl: "/manifest/all30.mpd",
        description: "All Access 3.0 Stream",
        tokenExpiresAt: provider.tokenStore.all30 ? new Date(provider.tokenStore.all30.expiresAt).toISOString() : null
      },
      {
        number: "06",
        id: "cam-6",
        name: "HOUSE TALK",
        alias: "talk",
        status: "LIVE",
        manifestUrl: "/manifest/talk.mpd",
        description: "PBB House Talk Live",
        note: "Open Akamai stream (no expiring token required)"
      }
    ];

    const liveCount = cams.filter(c => c.status === "LIVE").length;

    res.end(JSON.stringify({
      success: true,
      timestamp: new Date().toISOString(),
      summary: `${liveCount}/${cams.length} LIVE`,
      cams: cams
    }, null, 2));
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

server.listen(PORT, '0.0.0.0', () => {
  console.log('='.repeat(55));
  console.log(` 🟡 Kuya Cam Direct-Akamai Relay is RUNNING!`);
  console.log(` 🌐 Open in your browser: http://localhost:${PORT}`);
  console.log(` ⚡ Direct CDN Chunks: absp-live.akamaized.net`);
  console.log('='.repeat(55));
  provider.tokens.statusAll().forEach(t => {
    console.log(` 🔑 ${t.alias.padEnd(5)} ${t.status.padEnd(9)} expires ${t.expiresAt || '—'} (${t.source || 'none'})`);
  });
  // Phase 4: background token auto-refresh (pbbcollab upstream, on-air hours only)
  provider.tokens.startAuto();
});
