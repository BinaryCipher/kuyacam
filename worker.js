// Cloudflare Worker: serves /api/streams and /api/manifest; static files come from [assets].
import handler from './api/streams.js';

async function streams(request, env) {
  Object.assign(process.env, env); // handler reads secrets from process.env
  const url = new URL(request.url);
  const req = {
    method: request.method,
    headers: Object.fromEntries(request.headers),
    query: Object.fromEntries(url.searchParams),
    body: request.method === 'POST' ? await request.json().catch(() => null) : null
  };
  let status = 200;
  const headers = {};
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(s) { status = s; return res; },
    json(obj) {
      return new Response(JSON.stringify(obj), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
    }
  };
  return handler(req, res);
}

async function manifest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*'
      }
    });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get('id') || 'all';

  try {
    const upstream = await fetch(`https://pbblive.top/api/manifest?id=${encodeURIComponent(id)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://pbblive.top/pbb3/',
        'Origin': 'https://pbblive.top'
      }
    });

    if (!upstream.ok) {
      return new Response(`Upstream manifest error: ${upstream.status}`, {
        status: upstream.status,
        headers: { 'Access-Control-Allow-Origin': '*' }
      });
    }

    const xml = await upstream.text();
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      }
    });
  } catch (err) {
    return new Response('Manifest fetch failed: ' + err.message, {
      status: 502,
      headers: { 'Access-Control-Allow-Origin': '*' }
    });
  }
}

export default {
  fetch(request, env) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/api/streams') return streams(request, env);
    if (pathname === '/api/manifest' || pathname === '/api/manifest.mpd') return manifest(request);
    return env.ASSETS.fetch(request);
  }
};
