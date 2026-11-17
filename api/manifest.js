/**
 * Dynamic MPEG-DASH Manifest Proxy
 * Path: /api/manifest
 * Fetches real-time signed manifests from pbblive.top with full CORS support.
 */
const https = require('https');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    return res.status(204).end();
  }

  const id = req.query.id || 'all';
  const targetUrl = `https://pbblive.top/api/manifest?id=${encodeURIComponent(id)}`;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  https.get(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Referer': 'https://pbblive.top/pbb3/',
      'Origin': 'https://pbblive.top'
    }
  }, (upstream) => {
    res.status(upstream.statusCode);
    upstream.pipe(res);
  }).on('error', (err) => {
    res.status(502).json({ error: 'Manifest proxy error', message: err.message });
  });
};
