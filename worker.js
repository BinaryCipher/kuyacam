// Cloudflare Worker: Serves Akamai MPEG-DASH manifest.mpd proxies and /api/streams
import handler from './api/streams.js';

const STREAMS_META = {
  'pbbcollab30allaccesslivestream': {
    id: 'cam-1',
    name: 'ALL ACCESS',
    kid: '8150b74d-1632-4bb4-b2ff-62e3e202fc7a',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAGBULdNFjJLtLL/YuPiAvx6AAAAAA==',
    prefix: 'manifest_'
  },
  'pbbcollab30allaccesslivestream-diningarea': {
    id: 'cam-2',
    name: 'DINING AREA',
    kid: 'ea6588d0-30c9-4ca8-9925-ac0c49974430',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAHqZYjQMMlMqJklrAxJl0QwAAAAAA==',
    prefix: 'manifest_'
  },
  'pbbcollab30allaccesslivestream-externalden': {
    id: 'cam-3',
    name: 'EXTERNAL DEN',
    kid: 'b750a407-36a2-4e60-b5a4-f256208b92c5',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAG3UKQHNqJOYLWk8lYgi5LFAAAAAA==',
    prefix: 'manifest_'
  },
  'pinoybigbrothercollabedition30live': {
    id: 'cam-4',
    name: 'MAIN LIVE',
    kid: '1044e7ec-e2d7-41bc-afe8-0d8613da104f',
    pssh: 'AAAANHBzc2gBAAAAEHfv7MCyTQKs4zweUuL7SwAAAAEQROfs4tdBvK/oDYYT2hBPAAAAAA==',
    prefix: 'manifest' // no underscore
  }
};

// Aliases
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

let cachedToken = null;
let tokenExpiresAt = 0;

async function getHdntlToken(env) {
  // 1. Manually specified token in Cloudflare Dashboard Secrets
  if (env && env.AKAMAI_HDNTL_TOKEN && env.AKAMAI_HDNTL_TOKEN.trim()) {
    return env.AKAMAI_HDNTL_TOKEN.trim().replace(/^\?/, '');
  }

  // 2. Cached token still valid (refreshes 1 hour before expiry)
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt - 3600 * 1000) {
    return cachedToken;
  }

  // 3. Harvest fresh wildcard EdgeAuth token
  try {
    const res = await fetch('https://pbblive.top/api/manifest?id=all', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://pbblive.top/pbb3/',
        'Origin': 'https://pbblive.top'
      }
    });
    if (res.ok) {
      const xml = await res.text();
      const match = xml.match(/hdntl=([^"&<]+)/);
      if (match) {
        cachedToken = 'hdntl=' + match[1];
        const expMatch = match[1].match(/exp=(\d+)/);
        tokenExpiresAt = expMatch ? parseInt(expMatch[1], 10) * 1000 : (now + 12 * 3600 * 1000);
        return cachedToken;
      }
    }
  } catch (e) {
    console.error('[token] Auto-harvest failed:', e);
  }

  // 4. Default active fallback
  return 'hdntl=exp=1794947109~acl=/*~id=53df21c1-c511-4c6d-8707-893b6e2789e0~data=hdntl~hmac=fc478be9942ab6e3d01ef6cf37a60796b9413ff5d01e3935c081aed4c89851c9';
}

function generateMpd(streamKey, meta, token) {
  const baseUrl = `https://absp-live.akamaized.net/dash/live/2099522/${streamKey}`;
  const prefix = meta.prefix;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // Anchor to 12-hour broadcast epoch
  const epochStartMs = now - (now % (12 * 3600 * 1000));
  const availabilityStartTime = new Date(epochStartMs).toISOString();
  const elapsedSec = (now - epochStartMs) / 1000;
  const startNumber = Math.floor(epochStartMs / 1000) + Math.floor(elapsedSec / 4.004) - 4;

  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:cenc="urn:mpeg:cenc:2013" xsi:schemaLocation="urn:mpeg:dash:schema:mpd:2011 http://standards.iso.org/ittf/PubliclyAvailableStandards/MPEG-DASH_schema_files/DASH-MPD.xsd" type="dynamic" publishTime="${nowIso}" minimumUpdatePeriod="PT15S" availabilityStartTime="${availabilityStartTime}" minBufferTime="PT4S" suggestedPresentationDelay="PT16S" timeShiftBufferDepth="PT40S" profiles="urn:mpeg:dash:profile:isoff-live:2011">
  <Period start="PT0S" id="1">
    <AdaptationSet mimeType="video/mp4" frameRate="30000/1001" segmentAlignment="true" subsegmentAlignment="true" startWithSAP="1" subsegmentStartsWithSAP="1" bitstreamSwitching="false">
      <ContentProtection cenc:default_KID="${meta.kid}" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b">
        <cenc:pssh>${meta.pssh}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>
      
      <SegmentTemplate timescale="90000" duration="360360" startNumber="${startNumber}"/>
      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4028">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${prefix}1080p_$Number$.mp4?${token}" initialization="${baseUrl}/${prefix}1080p_init.mp4?${token}"/>
      </Representation>
      <Representation id="2" width="1280" height="720" bandwidth="2000000" codecs="avc1.4d401f">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${prefix}720p_$Number$.mp4?${token}" initialization="${baseUrl}/${prefix}720p_init.mp4?${token}"/>
      </Representation>
      <Representation id="3" width="640" height="360" bandwidth="1000000" codecs="avc1.4d401e">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${prefix}360p_$Number$.mp4?${token}" initialization="${baseUrl}/${prefix}360p_init.mp4?${token}"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="0" startWithSAP="1">
      <ContentProtection cenc:default_KID="${meta.kid}" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b">
        <cenc:pssh>${meta.pssh}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>
      
      <SegmentTemplate timescale="48000" duration="192192" startNumber="${startNumber}" media="${baseUrl}/${prefix}audio_$Number$.mp4?${token}" initialization="${baseUrl}/${prefix}audio_init.mp4?${token}"/>
      <Representation id="5" bandwidth="96000" audioSamplingRate="48000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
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

  const rawKey = streamParam.replace(/\.mpd$/i, '').trim();
  const streamKey = ALIASES[rawKey] || rawKey;
  const meta = STREAMS_META[streamKey];

  if (!meta) {
    return new Response(`Unknown stream: ${streamParam}`, { status: 404 });
  }

  const token = await getHdntlToken(env);
  const mpdXml = generateMpd(streamKey, meta, token);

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

    // 1. Exact Akamai Path Match: /dash/live/2099522/:stream/manifest.mpd
    const akamaiMatch = pathname.match(/^\/dash\/live\/2099522\/([^\/]+)\/manifest\.mpd$/i);
    if (akamaiMatch) {
      return handleMpdRequest(akamaiMatch[1], request, env);
    }

    // 2. Convenience Manifest Routes: /manifest/:stream.mpd or /manifest/:stream
    const manifestMatch = pathname.match(/^\/manifest\/([^\/]+)$/i);
    if (manifestMatch) {
      return handleMpdRequest(manifestMatch[1], request, env);
    }

    // 3. API Manifest Route: /api/manifest?id=... or ?stream=...
    if (pathname === '/api/manifest' || pathname === '/api/manifest.mpd') {
      const id = url.searchParams.get('stream') || url.searchParams.get('id') || 'all';
      return handleMpdRequest(id, request, env);
    }

    // 4. Secure Streams Configuration API
    if (pathname === '/api/streams') {
      return streams(request, env);
    }

    // 5. Static Assets (index.html, styles.css, app.js)
    return env.ASSETS.fetch(request);
  }
};
