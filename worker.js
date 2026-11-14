// Cloudflare Worker: serves /api/streams via the Vercel handler in api/streams.js; static files come from [assets].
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

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === '/api/streams') return streams(request, env);
    return env.ASSETS.fetch(request);
  }
};
