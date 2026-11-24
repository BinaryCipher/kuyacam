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
        },
        {
          id: "cam-5", index: 4, number: "05", name: "EXTRA TASK", description: "Task Area & Challenges",
          alias: "task", url: "/manifest/task.mpd",
          kid: "b750a40736a24e60b5a4f256208b92c5", key: "af07292597f692726dcac2bd297ddf8e"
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

server.listen(PORT, '0.0.0.0', () => {
  console.log('='.repeat(55));
  console.log(` 🟡 Kuya Cam Direct-Akamai Relay is RUNNING!`);
  console.log(` 🌐 Open in your browser: http://localhost:${PORT}`);
  console.log(` ⚡ Direct CDN Chunks: absp-live.akamaized.net`);
  console.log('='.repeat(55));
});
