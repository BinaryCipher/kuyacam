// Cloudflare Worker: Serves Akamai MPEG-DASH manifest.mpd proxies and /api/streams
import handler from './api/streams.js';



const STREAMS_META = {
  'pbbcollab30allaccesslivestream': {
    id: 'cam-1',
    alias: 'all',
    name: 'ALL ACCESS',
    b64: 'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS8',
    kid: 'b75e0a83-15d0-499b-834c-00a3d5b91935',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAG3XgqDFdBJm4NMAKPVuRk1AAAAAA==',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T19:20:52.184Z',
    startNumber: 1794943247
  },
  'pbbcollab30allaccesslivestream-diningarea': {
    id: 'cam-2',
    alias: 'din',
    name: 'DINING AREA',
    b64: 'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS1kaW5pbmdhcmVhLw',
    kid: 'ea6588d0-30c9-4ca8-9925-ac0c49974430',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAHqZYjQMMlMqJklrAxJl0QwAAAAAA==',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T00:36:47.908Z',
    startNumber: 1794875802
  },
  'pbbcollab30allaccesslivestream-externalden': {
    id: 'cam-3',
    alias: 'ext',
    name: 'EXTERNAL DEN',
    b64: 'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS1leHRlcm5hbGRlbi8',
    kid: 'b750a407-36a2-4e60-b5a4-f256208b92c5',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAG3UKQHNqJOYLWk8lYgi5LFAAAAAA==',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T00:37:57.041Z',
    startNumber: 1794875872
  },
  'pinoybigbrothercollabedition30live': {
    id: 'cam-4',
    alias: 'main',
    name: 'MAIN LIVE',
    b64: 'L2Rhc2gvbGl2ZS8yMDk5NTIyL3Bpbm95YmlnYnJvdGhlcmNvbGxhYmVkaXRpb24zMGxpdmUv',
    kid: '1044e7ec-e2d7-41bc-afe8-0d8613da104f',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAEQROfs4tdBvK/oDYYT2hBPAAAAAA==',
    vPrefix: 'manifest1080p_', // Cam 4 has no underscore before 1080p
    vInit: 'manifest1080p_init.mp4',
    ast: '2026-11-16T23:48:50.176Z',
    startNumber: 1794872925
  }
};

// Route aliases
const ALIASES = {
  'all': 'pbbcollab30allaccesslivestream',
  'cam1': 'pbbcollab30allaccesslivestream',
  'cam-1': 'pbbcollab30allaccesslivestream',
  'din': 'pbbcollab30allaccesslivestream-diningarea',
  'cam2': 'pbbcollab30allaccesslivestream-diningarea',
  'cam-2': 'pbbcollab30allaccesslivestream-diningarea',
  'ext': 'pbbcollab30allaccesslivestream-externalden',
  'cam3': 'pbbcollab30allaccesslivestream-externalden',
  'cam-3': 'pbbcollab30allaccesslivestream-externalden',
  'main': 'pinoybigbrothercollabedition30live',
  'cam4': 'pinoybigbrothercollabedition30live',
  'cam-4': 'pinoybigbrothercollabedition30live'
};

const B64_MAP = {
  'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS8': 'pbbcollab30allaccesslivestream',
  'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS1kaW5pbmdhcmVhLw': 'pbbcollab30allaccesslivestream-diningarea',
  'L2Rhc2gvbGl2ZS8yMDk5NTIyL3BiYmNvbGxhYjMwYWxsYWNjZXNzbGl2ZXN0cmVhbS1leHRlcm5hbGRlbi8': 'pbbcollab30allaccesslivestream-externalden',
  'L2Rhc2gvbGl2ZS8yMDk5NTIyL3Bpbm95YmlnYnJvdGhlcmNvbGxhYmVkaXRpb24zMGxpdmUv': 'pinoybigbrothercollabedition30live'
};

let manifestCache = new Map();

/**
 * Self-Hosted Chunk Proxy
 * Proxies live video & audio .mp4 segments directly from Akamai with authorized iWantTFC headers
 * and caches them at Cloudflare Edge to eliminate third-party dependencies.
 */
async function handleStreamChunk(camOrB64, filename, request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400'
      }
    });
  }

  let streamKey = ALIASES[camOrB64] || B64_MAP[camOrB64] || camOrB64;
  if (!STREAMS_META[streamKey]) {
    try {
      const decoded = atob(camOrB64.replace(/-/g, '+').replace(/_/g, '/'));
      const match = decoded.match(/\/dash\/live\/2099522\/([^\/]+)/);
      if (match) streamKey = match[1];
    } catch (e) {}
  }

  const meta = STREAMS_META[streamKey];
  
  // 1. If recognized as a known internal stream, proxy directly from Akamai
  if (meta) {
    const akamaiUrl = `https://absp-live.akamaized.net/dash/live/2099522/${streamKey}/${filename}`;

    const upstreamHeaders = new Headers();
    upstreamHeaders.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    upstreamHeaders.set('Origin', 'https://www.iwanttfc.com');
    upstreamHeaders.set('Referer', 'https://www.iwanttfc.com/');
    if (request.headers.has('range')) {
      upstreamHeaders.set('range', request.headers.get('range'));
    }

    try {
      const upstream = await fetch(akamaiUrl, {
        headers: upstreamHeaders,
        cf: {
          cacheEverything: true,
          cacheTtl: 31536000
        }
      });

      const resHeaders = new Headers(upstream.headers);
      resHeaders.set('Access-Control-Allow-Origin', '*');
      resHeaders.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      resHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      resHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');

      return new Response(upstream.body, {
        status: upstream.status,
        headers: resHeaders
      });
    } catch (err) {
      return new Response(`Akamai chunk proxy error: ${err.message}`, {
        status: 502,
        headers: { 'Access-Control-Allow-Origin': '*' }
      });
    }
  }

  // 2. Otherwise, proxy tokenized upstream chunk from pbbcollab.com
  const pbbTargets = [
    `https://pbbcollab.com/stream/${camOrB64}/${filename}`,
    `https://pbbcollab.com/api//stream/${camOrB64}/${filename}`,
    `https://pbbcollab.com/api/stream/${camOrB64}/${filename}`
  ];

  const pbbHeaders = new Headers();
  pbbHeaders.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
  pbbHeaders.set('Origin', 'https://pbbcollab.com');
  pbbHeaders.set('Referer', 'https://pbbcollab.com/live');
  if (request.headers.has('range')) {
    pbbHeaders.set('range', request.headers.get('range'));
  }

  for (const targetUrl of pbbTargets) {
    try {
      const upstream = await fetch(targetUrl, {
        headers: pbbHeaders,
        cf: {
          cacheEverything: true,
          cacheTtl: 31536000
        }
      });

      if (upstream.ok || upstream.status === 206) {
        const resHeaders = new Headers(upstream.headers);
        resHeaders.set('Access-Control-Allow-Origin', '*');
        resHeaders.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        resHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
        resHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');

        return new Response(upstream.body, {
          status: upstream.status,
          headers: resHeaders
        });
      }
    } catch (err) {
      console.warn(`[chunk] Failed fetching from ${targetUrl}:`, err.message);
    }
  }

  return new Response(`Unknown stream or chunk not found: ${camOrB64}/${filename}`, {
    status: 404,
    headers: { 'Access-Control-Allow-Origin': '*' }
  });
}

function generateMpd(streamKey, meta, origin) {
  const baseUrl = `${origin}/api/stream/${meta.alias}`;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const availabilityStartTime = meta.ast;
  const startNumber = meta.startNumber;

  const isCam4 = (streamKey === 'pinoybigbrothercollabedition30live');
  const v1080Prefix = isCam4 ? 'manifest1080p_' : 'manifest_1080p_';
  const v1080Init = isCam4 ? 'manifest1080p_init.mp4' : 'manifest_1080p_init.mp4';
  const v720Prefix = isCam4 ? 'manifest720p_' : 'manifest_720p_';
  const v720Init = isCam4 ? 'manifest720p_init.mp4' : 'manifest_720p_init.mp4';
  const v360Prefix = isCam4 ? 'manifest360p_' : 'manifest_360p_';
  const v360Init = isCam4 ? 'manifest360p_init.mp4' : 'manifest_360p_init.mp4';

  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:cenc="urn:mpeg:cenc:2013" xsi:schemaLocation="urn:mpeg:dash:schema:mpd:2011 http://standards.iso.org/ittf/PubliclyAvailableStandards/MPEG-DASH_schema_files/DASH-MPD.xsd" type="dynamic" publishTime="${nowIso}" minimumUpdatePeriod="PT4S" availabilityStartTime="${availabilityStartTime}" minBufferTime="PT4S" suggestedPresentationDelay="PT20S" timeShiftBufferDepth="PT40.040S" profiles="urn:mpeg:dash:profile:isoff-live:2011">
  <Period start="PT0S" id="1">
    <AdaptationSet mimeType="video/mp4" frameRate="30000/1001" segmentAlignment="true" subsegmentAlignment="true" startWithSAP="1" subsegmentStartsWithSAP="1" bitstreamSwitching="false">
      <ContentProtection cenc:default_KID="${meta.kid}" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b">
        <cenc:pssh>${meta.pssh}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>
      
      <SegmentTemplate timescale="90000" duration="360360" startNumber="${startNumber}"/>
      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4028">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${v1080Prefix}$Number$.mp4" initialization="${baseUrl}/${v1080Init}"/>
      </Representation>
      <Representation id="2" width="1280" height="720" bandwidth="2000000" codecs="avc1.4d401f">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${v720Prefix}$Number$.mp4" initialization="${baseUrl}/${v720Init}"/>
      </Representation>
      <Representation id="3" width="640" height="360" bandwidth="1000000" codecs="avc1.4d401e">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${v360Prefix}$Number$.mp4" initialization="${baseUrl}/${v360Init}"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="0" startWithSAP="1">
      <ContentProtection cenc:default_KID="${meta.kid}" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b">
        <cenc:pssh>${meta.pssh}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>
      
      <SegmentTemplate timescale="48000" duration="192192" startNumber="${startNumber}" media="${baseUrl}/manifest_audio_$Number$.mp4" initialization="${baseUrl}/manifest_audio_init.mp4"/>
      <Representation id="5" bandwidth="96000" audioSamplingRate="48000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
  <UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014" value="${nowIso}"/>
</MPD>`;
}

async function handleMpdRequest(streamParam, request, env) {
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
  const origin = url.origin;

  const rawKey = streamParam.replace(/\.mpd$/i, '').trim();
  const streamKey = ALIASES[rawKey] || rawKey;
  const meta = STREAMS_META[streamKey];

  if (!meta) {
    return new Response(`Unknown stream: ${streamParam}`, { status: 404 });
  }

  // Server selection: s1, s2, s3, s4 (defaults to s1)
  let srv = (url.searchParams.get('srv') || url.searchParams.get('server') || 's1').toLowerCase();
  if (!/^s[1-4]$/.test(srv)) {
    srv = 's1';
  }

  // 1. Check local cache (valid for 3 seconds)
  const now = Date.now();
  const cacheKey = `${meta.alias}_${srv}`;
  const cached = manifestCache.get(cacheKey);
  if (cached && now - cached.time < 3000) {
    return new Response(cached.xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      }
    });
  }

  // 2. Fetch live dynamic manifest from pbbcollab.com upstream
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const upstreamUrl = `https://pbbcollab.com/api/live/mpd/${meta.alias}.mpd?srv=${srv}`;

    let upstream = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://pbbcollab.com/live',
        'Origin': 'https://pbbcollab.com'
      },
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (upstream && upstream.ok) {
      let xml = await upstream.text();
      if (xml.includes('<MPD') && xml.includes('SegmentTemplate')) {
        // Rewrite chunk URLs (whether /stream/, /api/stream/, or absolute URLs) to point to our self-hosted worker endpoint
        xml = xml.replace(/(?:https:\/\/[^"'\s<>]+)?\/(?:api\/+)?(?:stream|akamai)\/+/g, `${origin}/stream/`);
        xml = xml.replace(/(?:https:\/\/[^"'\s<>]+)?\/(?:api\/+)?time/g, `${origin}/api/time`);
        manifestCache.set(cacheKey, { xml, time: now });
        return new Response(xml, {
          status: 200,
          headers: {
            'Content-Type': 'application/dash+xml; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store, no-cache, must-revalidate'
          }
        });
      }
    }
  } catch (e) {
    console.warn(`[manifest] Upstream pbbcollab fetch failed for ${meta.alias} (${srv}), using generator:`, e.message);
  }

  // 3. Fallback: generate valid DASH MPD pointing to our own self-hosted chunk proxy
  const mpdXml = generateMpd(streamKey, meta, origin);
  return new Response(mpdXml, {
    status: 200,
    headers: {
      'Content-Type': 'application/dash+xml; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    }
  });
}

async function streams(request, env) {
  Object.assign(process.env, env);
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
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const cleanPath = pathname.replace(/\/+/g, '/');

    // 0. Time Sync Route: /api/time
    if (cleanPath === '/api/time') {
      return new Response(new Date().toISOString(), {
        status: 200,
        headers: {
          'Content-Type': 'text/plain',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        }
      });
    }

    // 1. Chunk Proxy Route: /stream/, /api/stream/, /api//stream/, /manifest/stream/, /akamai/, etc.
    const chunkMatch = cleanPath.match(/^(?:\/manifest|\/api)?\/(?:stream|akamai)\/([^\/]+)\/([^\/]+)$/i);
    if (chunkMatch) {
      return handleStreamChunk(chunkMatch[1], chunkMatch[2], request);
    }

    // 2. Exact Akamai Path Match: /dash/live/2099522/:stream/manifest.mpd
    const akamaiMatch = cleanPath.match(/^\/dash\/live\/2099522\/([^\/]+)\/manifest\.mpd$/i);
    if (akamaiMatch) {
      return handleMpdRequest(akamaiMatch[1], request, env);
    }

    // 3. Convenience Manifest Routes: /manifest/:stream.mpd or /manifest/:stream
    const manifestMatch = cleanPath.match(/^\/manifest\/([^\/]+)$/i);
    if (manifestMatch) {
      return handleMpdRequest(manifestMatch[1], request, env);
    }

    // 3b. Upstream matching route: /api/live/mpd/:stream.mpd or /api/live/mpd/:stream
    const liveMpdMatch = cleanPath.match(/^\/api\/live\/mpd\/([^\/]+)$/i);
    if (liveMpdMatch) {
      return handleMpdRequest(liveMpdMatch[1], request, env);
    }

    // 4. API Manifest Route: /api/manifest?id=... or ?stream=...
    if (cleanPath === '/api/manifest' || cleanPath === '/api/manifest.mpd') {
      const id = url.searchParams.get('stream') || url.searchParams.get('id') || 'all';
      return handleMpdRequest(id, request, env);
    }

    // 5. Secure Streams Configuration API
    if (cleanPath === '/api/streams') {
      return streams(request, env);
    }

    // 6. Static Assets (index.html, styles.css, app.js)
    return env.ASSETS.fetch(request);
  }
};
