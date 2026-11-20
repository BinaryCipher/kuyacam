/**
 * Dynamic MPEG-DASH Manifest Proxy
 * Path: /api/manifest
 * Fetches real-time signed manifests from pbbcollab.com with full CORS support.
 * Upstream URL format: https://pbbcollab.com/api/live/mpd/{alias}.mpd?srv={s1-s4}
 */
const https = require('https');

const ALIAS_MAP = {
  '1': 'all',
  'cam1': 'all',
  'cam-1': 'all',
  'all': 'all',
  '2': 'din',
  'cam2': 'din',
  'cam-2': 'din',
  'din': 'din',
  'dining': 'din',
  '3': 'ext',
  'cam3': 'ext',
  'cam-3': 'ext',
  'ext': 'ext',
  '4': 'main',
  'cam4': 'main',
  'cam-4': 'main',
  'main': 'main'
};

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    return res.status(204).end();
  }

  const rawId = String(req.query.id || req.query.stream || 'all').toLowerCase().replace(/\.mpd$/i, '');
  const alias = ALIAS_MAP[rawId] || rawId || 'all';

  // Server selection: s1, s2, s3, s4 (defaults to s1)
  let srv = String(req.query.srv || req.query.server || 's1').toLowerCase();
  if (!/^s[1-4]$/.test(srv)) {
    srv = 's1';
  }

  const targetUrl = `https://pbbcollab.com/api/live/mpd/${alias}.mpd?srv=${encodeURIComponent(srv)}`;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  https.get(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Referer': 'https://pbbcollab.com/live',
      'Origin': 'https://pbbcollab.com'
    }
  }, (upstream) => {
    let data = '';
    upstream.setEncoding('utf8');
    upstream.on('data', chunk => { data += chunk; });
    upstream.on('end', () => {
      res.status(upstream.statusCode);
      if (data.includes('<MPD')) {
        data = data.replace(/(?:https:\/\/[^"'\s<>]+)?\/(?:api\/+)?(?:stream|akamai)\/+/g, 'https://pbbcollab.com/stream/');
      }
      res.send ? res.send(data) : res.end(data);
    });
  }).on('error', (err) => {
    res.status(502).json({ error: 'Manifest proxy error', message: err.message });
  });
};
