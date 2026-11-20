/**
 * Kuya Cam · Independent Direct-from-Akamai Stream Provider
 * 
 * Implements:
 * - Phase 1: Direct Akamai Channel Interface & DRM Mapping
 * - Phase 2: Token Extraction, Memory Caching & Direct Akamai Relay
 * 
 * All media chunks are fetched directly from Akamai CDN (absp-live.akamaized.net),
 * completely bypassing 3rd-party chunk rate limits and maintenance pauses!
 */

const AKAMAI_CHANNELS = {
  all: {
    name: "PBB All Access",
    alias: "all",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pbbcollab30allaccesslivestream/",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  },
  din: {
    name: "PBB Dining Area",
    alias: "din",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pbbcollab30allaccesslivestream-diningarea/",
    kid: "ea6588d030c94ca89925ac0c49974430",
    key: "3e6de4afee1eff8e14f9506b76ac9ee6"
  },
  ext: {
    name: "PBB External Den",
    alias: "ext",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pbbcollab30allaccesslivestream-externalden/",
    kid: "b750a40736a24e60b5a4f256208b92c5",
    key: "af07292597f692726dcac2bd297ddf8e"
  },
  main: {
    name: "PBB Main Live",
    alias: "main",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pinoybigbrothercollabedition30live/",
    kid: "1044e7ece2d741bcafe80d8613da104f",
    key: "f5e17f169ff05ea40c5d3f065f523942"
  }
};

const ALIAS_MAP = {
  '1': 'all', 'cam1': 'all', 'cam-1': 'all', 'all': 'all',
  '2': 'din', 'cam2': 'din', 'cam-2': 'din', 'din': 'din', 'dining': 'din',
  '3': 'ext', 'cam3': 'ext', 'cam-3': 'ext', 'ext': 'ext',
  '4': 'main', 'cam4': 'main', 'cam-4': 'main', 'main': 'main'
};

class StreamProvider {
  constructor() {
    // Akamai Edge tokens per channel
    this.tokenStore = {
      all: { token: '', expiresAt: 0 },
      din: { token: '', expiresAt: 0 },
      ext: { token: '', expiresAt: 0 },
      main: { token: '', expiresAt: 0 }
    };

    // In-memory cache for initialization segments (.mp4)
    this.initCache = new Map();
  }

  normalizeAlias(raw) {
    const s = String(raw || 'all').toLowerCase();
    return ALIAS_MAP[s] || 'all';
  }

  normalizeServer(srv) {
    const s = String(srv || 's1').toLowerCase();
    return /^s[1-4]$/.test(s) ? s : 's1';
  }

  /**
   * Phase 1: Retrieve and rewrite MPD manifest.
   * Discovers fresh Akamai tokens and routes all media chunks to our local proxy.
   */
  async getManifest(rawAlias, srv = 's1') {
    const alias = this.normalizeAlias(rawAlias);
    const s = this.normalizeServer(srv);

    const upstreamUrl = `https://pbbcollab.com/api/live/mpd/${alias}.mpd?srv=${s}`;
    const res = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://pbbcollab.com/live'
      }
    });

    if (!res.ok) {
      throw new Error(`Upstream manifest returned HTTP ${res.status}`);
    }

    const xml = await res.text();

    // Extract Akamai token (hdntl=...)
    const tokenMatch = xml.match(/(hdntl=[^"&\s]+)/);
    if (tokenMatch) {
      this.tokenStore[alias] = {
        token: tokenMatch[1],
        expiresAt: Date.now() + 3600000
      };
    }

    return this.rewriteManifest(xml, alias);
  }

  rewriteManifest(xml, alias) {
    // Point all media and initialization URLs to our local chunk proxy: /stream/:alias/:filename
    let out = xml.replace(/media="(?:\/stream\/[^/]+\/)?([^"?]+)(?:\?[^"]*)?"/g, `media="/stream/${alias}/$1"`);
    out = out.replace(/initialization="(?:\/stream\/[^/]+\/)?([^"?]+)(?:\?[^"]*)?"/g, `initialization="/stream/${alias}/$1"`);

    // Remove any external BaseURL that could divert the browser
    out = out.replace(/<BaseURL>[^<]+<\/BaseURL>/gi, '');

    return out;
  }

  /**
   * Phase 2: Media Chunk Relay & Range Streamer (Direct from Akamai CDN)
   */
  async getChunk(rawAlias, rawFilename, rangeHeader) {
    const alias = this.normalizeAlias(rawAlias);
    // Strip any leading query string if attached to filename
    const filename = rawFilename.split('?')[0];
    const isInit = filename.includes('init');
    const cacheKey = `${alias}:${filename}`;

    // Return in-memory cached init segment
    if (isInit && this.initCache.has(cacheKey)) {
      const cached = this.initCache.get(cacheKey);
      return {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'Content-Length': cached.length,
          'Cache-Control': 'public, max-age=31536000, immutable'
        },
        buffer: cached.buffer
      };
    }

    // Ensure we have a valid token
    let tokenEntry = this.tokenStore[alias];
    if (!tokenEntry || !tokenEntry.token || Date.now() > tokenEntry.expiresAt) {
      await this.getManifest(alias, 's1');
      tokenEntry = this.tokenStore[alias];
    }

    const chan = AKAMAI_CHANNELS[alias];
    const tokenQuery = tokenEntry?.token ? `?${tokenEntry.token}` : '';
    const akamaiUrl = `${chan.baseUrl}${filename}${tokenQuery}`;

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    };
    if (rangeHeader) {
      headers.range = rangeHeader;
    }

    const akamaiRes = await fetch(akamaiUrl, { headers });

    if (!akamaiRes.ok) {
      // If token expired, refresh manifest once and retry
      if (akamaiRes.status === 403) {
        console.warn(`[provider] Token expired on ${alias}/${filename}, refreshing Akamai token...`);
        await this.getManifest(alias, 's1');
        const retryToken = this.tokenStore[alias]?.token ? `?${this.tokenStore[alias].token}` : '';
        const retryRes = await fetch(`${chan.baseUrl}${filename}${retryToken}`, { headers });
        if (retryRes.ok) {
          return this.formatChunkResponse(retryRes, alias, filename, isInit, cacheKey);
        }
      }
      throw new Error(`Akamai returned HTTP ${akamaiRes.status} for ${filename}`);
    }

    return this.formatChunkResponse(akamaiRes, alias, filename, isInit, cacheKey);
  }

  async formatChunkResponse(res, alias, filename, isInit, cacheKey) {
    const resHeaders = {
      'Content-Type': res.headers.get('content-type') || 'video/mp4',
      'Cache-Control': isInit ? 'public, max-age=31536000, immutable' : 'no-cache, no-store'
    };
    if (res.headers.get('content-length')) resHeaders['Content-Length'] = res.headers.get('content-length');
    if (res.headers.get('content-range')) resHeaders['Content-Range'] = res.headers.get('content-range');
    if (res.headers.get('accept-ranges')) resHeaders['Accept-Ranges'] = res.headers.get('accept-ranges');

    if (isInit) {
      const buf = Buffer.from(await res.arrayBuffer());
      this.initCache.set(cacheKey, {
        buffer: buf,
        contentType: resHeaders['Content-Type'],
        length: buf.length
      });
      return { status: res.status, headers: resHeaders, buffer: buf };
    }

    return {
      status: res.status,
      headers: resHeaders,
      stream: res.body
    };
  }

  getChannels() {
    return AKAMAI_CHANNELS;
  }
}

module.exports = new StreamProvider();
