// Cloudflare Worker: Serves Akamai MPEG-DASH manifest.mpd proxies and /api/streams
import handler from './api/streams.js';

const REF_TIMESTAMP = 1794889216; // 2026-11-17T04:20:16.000Z reference anchor
const REF_SEGMENTS = {
  'pbbcollab30allaccesslivestream': 1794879109,
  'pbbcollab30allaccesslivestream-diningarea': 1794879150,
  'pbbcollab30allaccesslivestream-externalden': 1794879203,
  'pinoybigbrothercollabedition30live': 1794876993
};

const STREAMS_META = {
  'pbbcollab30allaccesslivestream': {
    id: 'cam-1',
    name: 'ALL ACCESS',
    kid: 'b75e0a83-15d0-499b-834c-00a3d5b91935',
    pssh: 'AAAAP3Bzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAAB8SELdeCoMV0Embg0wAo9W5GTUaBWV6ZHJtSOPclZsG',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T19:20:52.184Z',
    startNumber: 1794943247
  },
  'pbbcollab30allaccesslivestream-diningarea': {
    id: 'cam-2',
    name: 'DINING AREA',
    kid: 'ea6588d0-30c9-4ca8-9925-ac0c49974430',
    pssh: 'AAAAP3Bzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAAB8SEOpliNAwyUyomSWsDEmXRDAaBWV6ZHJtSOPclZsG',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T00:36:47.908Z',
    startNumber: 1794875802
  },
  'pbbcollab30allaccesslivestream-externalden': {
    id: 'cam-3',
    name: 'EXTERNAL DEN',
    kid: 'b750a407-36a2-4e60-b5a4-f256208b92c5',
    pssh: 'AAAAP3Bzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAAB8SELdQpAc2ok5gtaTyViCLksUaBWV6ZHJtSOPclZsG',
    vPrefix: 'manifest_1080p_',
    vInit: 'manifest_1080p_init.mp4',
    ast: '2026-11-17T00:37:57.041Z',
    startNumber: 1794875872
  },
  'pinoybigbrothercollabedition30live': {
    id: 'cam-4',
    name: 'MAIN LIVE',
    kid: '1044e7ec-e2d7-41bc-afe8-0d8613da104f',
    pssh: 'AAACuHBzc2gAAAAAmgTweZhAQoarkuZb4IhflQAAApiYAgAAAQABAI4CPABXAFIATQBIAEUAQQBEAEUAUgAgAHgAbQBsAG4AcwA9ACIAaAB0AHQAcAA6AC8ALwBzAGMAaABlAG0AYQBzAC4AbQBpAGMAcgBvAHMAbwBmAHQALgBjAG8AbQAvAEQAUgBNAC8AMgAwADAANwAvADAAMwAvAFAAbABhAHkAUgBlAGEAZAB5AEgAZQBhAGQAZQByACIAIAB2AGUAcgBzAGkAbwBuAD0AIgA0AC4AMAAuADAALgAwACIAPgA8AEQAQQBUAEEAPgA8AFAAUgBPAFQARQBDAFQASQBOAEYATwA+ADwASwBFAFkATABFAE4APgAxADYAPAAvAEsARQBZAEwARQBOAD4APABBAEwARwBJAEQAPgBBAEUAUwBDAFQAUgA8AC8AQQBMAEcASQBEAD4APAAvAFAAUgBPAFQARQBDAFQASQBOAEYATwA+ADwASwBJAEQAPgA3AE8AZABFAEUATgBmAGkAdgBFAEcAdgA2AEEAMgBHAEUAOQBvAFEAVAB3AD0APQA8AC8ASwBJAEQAPgA8AEMASABFAEMASwBTAFUATQA+ADcAZwBYAGEAUQA0AFIAaABUAGkAYwA9ADwALwBDAEgARQBDAEsAUwBVAE0APgA8AEwAQQBfAFUAUgBMAD4AaAB0AHQAcABzADoALwAvAHAAbABhAHkAcgBlAGEAZAB5AC4AZQB6AGQAcgBtAC4AYwBvAG0ALwBjAGUAbgBjAHkALwBwAHIAZQBhAHUAdABoAC4AYQBzAHAAeAA/AHAAWAA9ADQARgA1AEYAMwA0ADwALwBMAEEAXwBVAFIATAA+ADwALwBEAEEAVABBAD4APAAvAFcAUgBNAEgARQBBAEQARQBSAD4A',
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

let cachedToken = null;
let tokenExpiresAt = 0;

async function getHdntlToken(env) {
  // 1. Manually specified token in Cloudflare Dashboard Secrets (AKAMAI_HDNTL_TOKEN)
  if (env && env.AKAMAI_HDNTL_TOKEN && env.AKAMAI_HDNTL_TOKEN.trim()) {
    return env.AKAMAI_HDNTL_TOKEN.trim().replace(/^\?/, '');
  }

  // 2. Use cached token if still valid (until 1 hour before expiry)
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt - 3600 * 1000) {
    return cachedToken;
  }

  // 3. Try harvesting fresh token from upstream if available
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
    console.warn('[token] Auto-harvest failed, using active master token:', e.message);
  }

  // 4. Active wildcard token (exp = 1795055374)
  return 'hdntl=exp=1795055374~acl=/*~id=87587a9d-61ad-410f-abe0-9c662d9f2260~data=hdntl~hmac=f9a28f5717caa333b5c8d56ac57555d167436686b70cafe1a48b41c183378159';
}

function generateMpd(streamKey, meta, token) {
  const baseUrl = `https://absp-live.akamaized.net/dash/live/2099522/${streamKey}`;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // Reference-anchored timeline: perfectly aligns with live Akamai DVR segments
  const availabilityStartTime = meta.ast || new Date(REF_TIMESTAMP * 1000).toISOString();
  const startNumber = meta.startNumber || REF_SEGMENTS[streamKey] || 1794879109;

  const isCam4 = (streamKey === 'pinoybigbrothercollabedition30live');
  const v720Prefix = isCam4 ? 'manifest720p_' : 'manifest_720p_';
  const v720Init = isCam4 ? 'manifest720p_init.mp4' : 'manifest_720p_init.mp4';
  const v360Prefix = isCam4 ? 'manifest360p_' : 'manifest_360p_';
  const v360Init = isCam4 ? 'manifest360p_init.mp4' : 'manifest_360p_init.mp4';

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
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${meta.vPrefix}$Number$.mp4?${token}" initialization="${baseUrl}/${meta.vInit}?${token}"/>
      </Representation>
      <Representation id="2" width="1280" height="720" bandwidth="2000000" codecs="avc1.4d401f">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${v720Prefix}$Number$.mp4?${token}" initialization="${baseUrl}/${v720Init}?${token}"/>
      </Representation>
      <Representation id="3" width="640" height="360" bandwidth="1000000" codecs="avc1.4d401e">
        <SegmentTemplate duration="360360" startNumber="${startNumber}" media="${baseUrl}/${v360Prefix}$Number$.mp4?${token}" initialization="${baseUrl}/${v360Init}?${token}"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="0" startWithSAP="1">
      <ContentProtection cenc:default_KID="${meta.kid}" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b">
        <cenc:pssh>${meta.pssh}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>
      
      <SegmentTemplate timescale="48000" duration="192192" startNumber="${startNumber}" media="${baseUrl}/manifest_audio_$Number$.mp4?${token}" initialization="${baseUrl}/manifest_audio_init.mp4?${token}"/>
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
