/**
 * Kuya Cam · Direct-from-Akamai Stream Provider & Real-Time Decryption Relay (Phase 3 & Phase 4)
 * 
 * Features:
 * - Direct Akamai CDN live chunk streaming (absp-live.akamaized.net)
 * - Zero-Dependency Server-Side Decryption Relay (AES-128-CTR in Node.js)
 * - Converts encrypted ClearKey live streams to 100% standard unencrypted MP4 DASH
 * - Eliminates Chromium DRM canvas zeroing (enables silent 1-click video recording)
 * - Multi-quality representation tuning (1080p, 720p, 480p, 360p)
 * - Cam 4 Init Sanitization: strips rogue text tracks & PlayReady PSSH
 * - Automatic Akamai Edge token discovery and rotation
 * - In-memory initialization segment caching
 * - HTTP Keep-Alive Connection Pooling
 */

const https = require('https');
const crypto = require('crypto');
const { TokenManager } = require('./tokens');

const AKAMAI_CHANNELS = {
  all: {
    name: "PBB All Access",
    alias: "all",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pbbcollaballaccesslivestream/",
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
  },
  all30: {
    name: "PBB All Access 3.0",
    alias: "all30",
    baseUrl: "https://absp-live.akamaized.net/dash/live/2099522/pbbcollab30allaccesslivestream/",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  },
  talk: {
    name: "PBB House Talk",
    alias: "talk",
    baseUrl: "https://abslive.akamaized.net/dash/live/2027618/pbbhousetalk/",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd",
    noToken: true
  }
};

const CHANNEL_KEYS = {
  all: Buffer.from(AKAMAI_CHANNELS.all.key, 'hex'),
  din: Buffer.from(AKAMAI_CHANNELS.din.key, 'hex'),
  ext: Buffer.from(AKAMAI_CHANNELS.ext.key, 'hex'),
  main: Buffer.from(AKAMAI_CHANNELS.main.key, 'hex'),
  all30: Buffer.from(AKAMAI_CHANNELS.all30.key, 'hex'),
  talk: Buffer.from(AKAMAI_CHANNELS.talk.key, 'hex')
};

const ALIAS_MAP = {
  '1': 'all', 'cam1': 'all', 'cam-1': 'all', 'all': 'all',
  '2': 'din', 'cam2': 'din', 'cam-2': 'din', 'din': 'din', 'dining': 'din',
  '3': 'ext', 'cam3': 'ext', 'cam-3': 'ext', 'ext': 'ext',
  '4': 'main', 'cam4': 'main', 'cam-4': 'main', 'main': 'main',
  '5': 'all30', 'cam5': 'all30', 'cam-5': 'all30', 'all30': 'all30', 'extra': 'all30',
  '6': 'talk', 'cam6': 'talk', 'cam-6': 'talk', 'talk': 'talk', 'housetalk': 'talk'
};

// Seed tokens — only used to create tokens.json on first run. Update tokens from the in-app 🔑 Tokens panel.
const SEED_PARAMS = {
  all: "hdntl=exp=1795587278~acl=%2f*~id=b11ac2ef-8885-4c54-a02a-ee86c496466c~data=hdntl~hmac=aadebcb7f10f9f925259b1e94e8eeb122049220b222fa56342e2d8b40f4a701d&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30Extra&conparid=09f9149f-acaa-42ca-a18f-5e2735f5de6a&contentType=Live&content_id=09f9149f-acaa-42ca-a18f-5e2735f5de6a&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=1f0a40a3-587e-5424-9455-b9676cdda46f&dnt=0&dur=50400&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=b11ac2ef-8885-4c54-a02a-ee86c496466c&title=PBBCollab30Extra&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F158.0.0.0%20Safari%2F537.36&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F09f9149f-acaa-42ca-a18f-5e2735f5de6a&us_privacy=1---&sentinel=awake",
  din: "hdntl=exp=1795587278~acl=%2f*~id=b11ac2ef-8885-4c54-a02a-ee86c496466c~data=hdntl~hmac=aadebcb7f10f9f925259b1e94e8eeb122049220b222fa56342e2d8b40f4a701d&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30Extra&conparid=09f9149f-acaa-42ca-a18f-5e2735f5de6a&contentType=Live&content_id=09f9149f-acaa-42ca-a18f-5e2735f5de6a&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=1f0a40a3-587e-5424-9455-b9676cdda46f&dnt=0&dur=50400&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=b11ac2ef-8885-4c54-a02a-ee86c496466c&title=PBBCollab30Extra&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F158.0.0.0%20Safari%2F537.36&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F09f9149f-acaa-42ca-a18f-5e2735f5de6a&us_privacy=1---&sentinel=awake",
  ext: "hdntl=exp=1795579119~acl=%2f*~id=b96e83de-4cd9-48a5-b1a8-3258744db946~data=hdntl~hmac=024189f9fbe9eb0c9e67c54a179fc42100e047b9c2a7fe8ba536f257c884d10b&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30ExtraTask&conparid=c46ccfc3-9017-4e77-a2a5-a5d8b0073754&contentType=Live&content_id=c46ccfc3-9017-4e77-a2a5-a5d8b0073754&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=892435e7-9de6-51ea-90b8-092390c9fa07&dnt=0&dur=0&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=en&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=G&sid=b96e83de-4cd9-48a5-b1a8-3258744db946&title=PBBCollab30ExtraTask&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F158.0.0.0%20Safari%2F537.36&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2Fc46ccfc3-9017-4e77-a2a5-a5d8b0073754&us_privacy=1---&sentinel=awake",
  main: "hdntl=exp=1795580250~acl=%2f*~id=8ea490a8-8d37-4230-8cf3-b118adf8bac8~data=hdntl~hmac=28fcc4f61a5544b8b1d49aa777f6da60b4f5fe3b129932830e7e095881d48236&app_bundle=&app_name=iwant&app_store_url=&channel_name=PinoyBigBrotherCollabEdition30LIVE&conparid=54bbba0c-ada2-41ec-ba51-05e6de5e8305&contentType=Live&content_id=54bbba0c-ada2-41ec-ba51-05e6de5e8305&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=882c6094-1ec5-5e6c-8395-0fcccabd4879&dnt=0&dur=0&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=8ea490a8-8d37-4230-8cf3-b118adf8bac8&title=PinoyBigBrotherCollabEdition30LIVE&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F158.0.0.0%20Safari%2F537.36&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F54bbba0c-ada2-41ec-ba51-05e6de5e8305&us_privacy=1---&sentinel=awake"
};

class StreamProvider {
  constructor() {
    // Akamai Edge tokens per channel — persisted in tokens.json (see tokens.js)
    this.tokens = new TokenManager(AKAMAI_CHANNELS, SEED_PARAMS, (alias, kid, key) => this.setChannelKey(alias, kid, key));
    this.tokens.onTokenChange = (alias) => this.clearInitCache(alias);
    this.tokenStore = this.tokens.store;

    // In-memory cache for initialization segments (.mp4)
    this.initCache = new Map();

    // High-performance keep-alive agent pool for Akamai CDN
    this.agent = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 60000,
      maxSockets: 64,
      maxFreeSockets: 16,
      timeout: 10000
    });
  }

  /** Swap the AES-128 ClearKey used by the decryption relay for a channel. */
  setChannelKey(alias, kid, key) {
    if (!AKAMAI_CHANNELS[alias] || !/^[0-9a-f]{32}$/i.test(key)) return;
    AKAMAI_CHANNELS[alias].kid = kid.toLowerCase();
    AKAMAI_CHANNELS[alias].key = key.toLowerCase();
    CHANNEL_KEYS[alias] = Buffer.from(key, 'hex');
    this.clearInitCache(alias);
  }

  clearInitCache(alias) {
    if (!this.initCache) return;
    for (const k of [...this.initCache.keys()]) {
      if (k.startsWith(alias + ':')) this.initCache.delete(k);
    }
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
   * Phase 3: Manifest Engine with Dynamic Quality Selection & Sanitized ClearKey DRM
   * Priority: Direct Akamai CDN live manifest (real-time edge without stale UTCTiming or Cloudflare proxies)
   * Fallback: Upstream pbbcollab.com proxy
   */
  async getManifest(rawAlias, srv = 's1', maxQuality = null, noAudio = false) {
    const alias = this.normalizeAlias(rawAlias);
    const channel = AKAMAI_CHANNELS[alias];

    // 1. Try Direct from Akamai first (params come from the persistent token store unless channel is open/noToken)
    const manifestParams = channel && channel.noToken ? null : this.tokens.getParams(alias);

    if (channel && channel.baseUrl) {
      try {
        const directAkamaiUrl = manifestParams ? `${channel.baseUrl}manifest.mpd?${manifestParams}` : `${channel.baseUrl}manifest.mpd`;
        const akamaiRes = await fetch(directAkamaiUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
            'Referer': 'https://www.iwanttfc.com/',
            'Origin': 'https://www.iwanttfc.com'
          },
          signal: AbortSignal.timeout(6000)
        });

        if (akamaiRes.ok) {
          const directXml = await akamaiRes.text();
          return this.rewriteManifest(directXml, alias, maxQuality, noAudio);
        }
      } catch (akamaiErr) {
        console.warn(`[manifest] Direct Akamai fetch failed for ${alias}, falling back to pbbcollab:`, akamaiErr.message);
      }
    }

    // 2. Fallback to pbbcollab.com proxy if direct Akamai fails
    const s = this.normalizeServer(srv);
    const upstreamUrl = `https://pbbcollab.com/api/live/mpd/${alias}.mpd?srv=${s}`;
    const res = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://pbbcollab.com/live'
      },
      signal: AbortSignal.timeout(5000)
    });

    if (!res.ok) {
      throw new Error(`Upstream manifest returned HTTP ${res.status}`);
    }

    const xml = await res.text();

    // Extract Akamai token (hdntl=...) if tokenStore does not already have an unexpired token
    const tokenMatch = xml.match(/(hdntl=[^"&\s]+)/);
    if (tokenMatch && (!this.tokenStore[alias]?.token || Date.now() > this.tokenStore[alias]?.expiresAt)) {
      try { this.tokens.set(alias, tokenMatch[1], 'auto:pbbcollab-fallback'); } catch (_) {}
    }

    return this.rewriteManifest(xml, alias, maxQuality, noAudio);
  }

  rewriteManifest(xml, alias, maxQuality, noAudio = false) {
    // Point all media and initialization URLs to our local chunk proxy: /stream/:alias/:filename
    // Robust against bare filenames, relative paths, or full CDN/worker URLs in upstream manifest
    let out = xml.replace(/media="([^"?]*\/)?([^"/\\?]+)(?:\?[^"]*)?"/g, `media="/stream/${alias}/$2"`);
    out = out.replace(/initialization="([^"?]*\/)?([^"/\\?]+)(?:\?[^"]*)?"/g, `initialization="/stream/${alias}/$2?v=clr2"`);

    // Remove any external BaseURL that could divert the browser
    out = out.replace(/<BaseURL>[^<]+<\/BaseURL>/gi, '');

    // Strip stale/frozen UTCTiming tags so Shaka Player synchronizes with the true live wall clock
    out = out.replace(/<UTCTiming[^>]*\/>/gi, '');
    out = out.replace(/<UTCTiming[\s\S]*?<\/UTCTiming>/gi, '');

    // Server-Side Decryption Relay: Strip ALL ContentProtection tags so Shaka Player sees standard unencrypted MP4 DASH.
    // This allows the browser to play pure clear video without attaching EME MediaKeys, eliminating DRM canvas zeroing!
    out = out.replace(/<ContentProtection[\s\S]*?<\/ContentProtection>/gi, '');
    out = out.replace(/<ContentProtection[^>]*\/>/gi, '');

    // For Cam 4: Strip phantom 480p representation which does not exist on Akamai (returns 404)
    if (alias === 'main') {
      out = out.replace(/<Representation[^>]+(?:height="480"|id="3")[^>]*>[\s\S]*?<\/Representation>/gi, '');
    }

    // Optional quality cap (e.g. max 720p if requested by user)
    if (maxQuality && (maxQuality === 720 || maxQuality === '720')) {
      out = out.replace(/<Representation[^>]+height="1080"[^>]*>[\s\S]*?<\/Representation>/gi, '');
    }

    // Optional strip audio (e.g. for side cameras in multi-camera composite)
    if (noAudio) {
      out = out.replace(/<AdaptationSet[^>]+(?:contentType="audio"|mimeType="audio\/mp4")[^>]*>[\s\S]*?<\/AdaptationSet>/gi, '');
    }

    return out;
  }

  /**
   * Phase 4: High-Throughput Media Chunk Relay (Direct from Akamai with Keep-Alive)
   */
  async getChunk(rawAlias, rawFilename, rangeHeader) {
    const alias = this.normalizeAlias(rawAlias);
    const filename = rawFilename.split('?')[0];
    const isInit = filename.includes('init');
    const cacheKey = `${alias}:${filename}`;

    // Return in-memory cached init segment (0ms latency)
    if (isInit && this.initCache.has(cacheKey)) {
      const cached = this.initCache.get(cacheKey);
      return {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'Content-Length': cached.length,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        },
        buffer: cached.buffer
      };
    }

    const chan = AKAMAI_CHANNELS[alias];
    let tokenQuery = '';
    if (!chan.noToken) {
      // Ensure active Akamai token
      let tokenEntry = this.tokenStore[alias];
      if (!tokenEntry || !tokenEntry.token || Date.now() > tokenEntry.expiresAt) {
        await this.getManifest(alias, 's1');
        tokenEntry = this.tokenStore[alias];
      }
      tokenQuery = tokenEntry?.token ? `?${tokenEntry.token}` : '';
    }
    const akamaiUrl = `${chan.baseUrl}${filename}${tokenQuery}`;

    return new Promise((resolve, reject) => {
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
        'Referer': 'https://www.iwanttfc.com/',
        'Origin': 'https://www.iwanttfc.com'
      };
      if (rangeHeader) headers['Range'] = rangeHeader;

      const req = https.get(akamaiUrl, { agent: this.agent, headers }, (res) => {
        // Handle token expiration: retry once with fresh manifest
        if (res.statusCode === 403) {
          res.resume();
          this.getManifest(alias, 's1').then(() => {
            const retryQuery = this.tokenStore[alias]?.token ? `?${this.tokenStore[alias].token}` : '';
            const retryReq = https.get(`${chan.baseUrl}${filename}${retryQuery}`, { agent: this.agent, headers }, (retryRes) => {
              if (retryRes.statusCode >= 400) {
                retryRes.resume();
                return reject(new Error(`Akamai returned HTTP ${retryRes.statusCode}`));
              }
              this.handleAkamaiStream(retryRes, alias, filename, isInit, cacheKey, resolve, reject);
            });
            retryReq.on('error', reject);
          }).catch(reject);
          return;
        }

        if (res.statusCode >= 400) {
          res.resume();
          return reject(new Error(`Akamai returned HTTP ${res.statusCode} for ${filename}`));
        }

        this.handleAkamaiStream(res, alias, filename, isInit, cacheKey, resolve, reject);
      });

      req.on('error', reject);
    });
  }

  handleAkamaiStream(res, alias, filename, isInit, cacheKey, resolve, reject) {
    const resHeaders = {
      'Content-Type': res.headers['content-type'] || 'video/mp4',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    };
    if (res.headers['content-range']) resHeaders['Content-Range'] = res.headers['content-range'];
    if (res.headers['accept-ranges']) resHeaders['Accept-Ranges'] = res.headers['accept-ranges'];

    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => {
      try {
        let buf = Buffer.concat(chunks);
        if (isInit) {
          // Cam 4 init sanitization: removes rogue text tracks
          if (alias === 'main') {
            buf = this.sanitizeInit(buf);
          }
          // Neutralize DRM in init segment (encv -> avc1, enca -> mp4a, sinf/pssh -> free)
          buf = this.cleanInit(buf);
          this.initCache.set(cacheKey, {
            buffer: buf,
            contentType: resHeaders['Content-Type'],
            length: buf.length
          });
        } else {
          // Decrypt live media chunk using native AES-128-CTR with chunk IVs
          const keyBuf = CHANNEL_KEYS[alias];
          if (keyBuf) {
            buf = this.decryptSegment(buf, keyBuf);
          }
        }
        resHeaders['Content-Length'] = buf.length;
        resolve({ status: res.statusCode, headers: resHeaders, buffer: buf });
      } catch (err) {
        console.error(`[provider] Error processing chunk ${alias}/${filename}:`, err);
        const rawBuf = Buffer.concat(chunks);
        resHeaders['Content-Length'] = rawBuf.length;
        resolve({ status: res.statusCode, headers: resHeaders, buffer: rawBuf });
      }
    });
    res.on('error', reject);
  }

  /**
   * Sanitizes MP4 Initialization Segment:
   * Replaces encrypted sample entries (encv -> avc1, enca -> mp4a) and removes sinf / pssh boxes,
   * converting the initialization stream to standard clear MP4.
   */
  cleanInit(buf) {
    if (!buf || buf.length < 8) return buf;
    try {
      let off = 0;
      while (off + 8 <= buf.length) {
        const sz = buf.readUInt32BE(off);
        const tp = buf.toString('latin1', off + 4, off + 8);
        if (sz < 8 || off + sz > buf.length) break;

        if (tp === 'moov') {
          this.walkMoov(buf, off + 8, off + sz);
        }
        off += sz;
      }
    } catch (e) {
      console.warn('[provider] cleanInit notice:', e.message);
    }
    return buf;
  }

  walkMoov(buf, start, end) {
    let off = start;
    while (off + 8 <= end) {
      const sz = buf.readUInt32BE(off);
      const tp = buf.toString('latin1', off + 4, off + 8);
      if (sz < 8 || off + sz > end) break;

      if (tp === 'pssh' || tp === 'sinf') {
        buf.write('free', off + 4, 'latin1');
        buf.fill(0, off + 8, off + sz);
      } else if (tp === 'encv') {
        buf.write('avc1', off + 4, 'latin1');
        this.walkMoov(buf, off + 86, off + sz);
      } else if (tp === 'enca') {
        buf.write('mp4a', off + 4, 'latin1');
        this.walkMoov(buf, off + 36, off + sz);
      } else if (tp === 'stsd') {
        this.walkMoov(buf, off + 16, off + sz);
      } else if (tp === 'trak' || tp === 'mdia' || tp === 'minf' || tp === 'stbl') {
        this.walkMoov(buf, off + 8, off + sz);
      }
      off += sz;
    }
  }

  /**
   * Real-Time Server-Side Media Segment Decryption:
   * Parses ISO-BMFF moof/traf/senc structures, extracts sample IVs & subsample ranges,
   * and decrypts the sample payloads using native Node.js AES-128-CTR in <5ms.
   * Neutralizes senc/saio/saiz/pssh boxes so Shaka sees standard clear media.
   */
  decryptSegment(buf, keyBuf) {
    if (!buf || buf.length < 16) return buf;
    try {
      let off = 0;
      while (off + 8 <= buf.length) {
        const sz = buf.readUInt32BE(off);
        const tp = buf.toString('latin1', off + 4, off + 8);
        if (sz < 8 || off + sz > buf.length) break;

        if (tp === 'moof') {
          const moofEnd = off + sz;
          let p = off + 8;
          const trafList = [];

          while (p + 8 <= moofEnd) {
            const bsz = buf.readUInt32BE(p);
            const btp = buf.toString('latin1', p + 4, p + 8);
            if (bsz < 8 || p + bsz > moofEnd) break;

            if (btp === 'pssh') {
              buf.write('free', p + 4, 'latin1');
              buf.fill(0, p + 8, p + bsz);
            } else if (btp === 'traf') {
              const trafEnd = p + bsz;
              let tfhdDefaultSampleSize = 0;
              let trunBox = null;
              let sencBox = null;
              let q = p + 8;

              while (q + 8 <= trafEnd) {
                const csz = buf.readUInt32BE(q);
                const ctp = buf.toString('latin1', q + 4, q + 8);
                if (csz < 8 || q + csz > trafEnd) break;

                if (ctp === 'tfhd') {
                  const flags = buf.readUInt32BE(q + 8) & 0xffffff;
                  let r = q + 16;
                  if (flags & 0x01) r += 8;
                  if (flags & 0x02) r += 4;
                  if (flags & 0x08) r += 4;
                  if (flags & 0x10 && r + 4 <= q + csz) tfhdDefaultSampleSize = buf.readUInt32BE(r);
                } else if (ctp === 'trun') {
                  trunBox = { offset: q, size: csz };
                } else if (ctp === 'senc') {
                  sencBox = { offset: q, size: csz };
                } else if (ctp === 'pssh' || ctp === 'saio' || ctp === 'saiz' || ctp === 'sbgp' || ctp === 'sgpd') {
                  buf.write('free', q + 4, 'latin1');
                  buf.fill(0, q + 8, q + csz);
                }
                q += csz;
              }

              if (trunBox && sencBox) {
                trafList.push({ tfhdDefaultSampleSize, trunBox, sencBox });
              }
            }
            p += bsz;
          }

          for (const traf of trafList) {
            const trun = traf.trunBox;
            const senc = traf.sencBox;
            const defaultSize = traf.tfhdDefaultSampleSize;
            const trunFlags = buf.readUInt32BE(trun.offset + 8) & 0xffffff;
            const sampleCount = buf.readUInt32BE(trun.offset + 12);
            if (sampleCount > 100000) break;

            let tPos = trun.offset + 16;
            let dataOffset = 0;
            if (trunFlags & 0x01) {
              dataOffset = buf.readInt32BE(tPos);
              tPos += 4;
            }
            if (trunFlags & 0x04) tPos += 4;

            const sampleSizes = new Uint32Array(sampleCount);
            for (let i = 0; i < sampleCount; i++) {
              if (trunFlags & 0x100) tPos += 4;
              if (trunFlags & 0x200) {
                sampleSizes[i] = buf.readUInt32BE(tPos);
                tPos += 4;
              } else {
                sampleSizes[i] = defaultSize;
              }
              if (trunFlags & 0x400) tPos += 4;
              if (trunFlags & 0x800) tPos += 4;
            }

            const sencFlags = buf.readUInt32BE(senc.offset + 8) & 0xffffff;
            const sencCount = buf.readUInt32BE(senc.offset + 12);
            let sPos = senc.offset + 16;
            let mediaCursor = off + dataOffset;
            const count = Math.min(sampleCount, sencCount);

            for (let j = 0; j < count; j++) {
              const iv = Buffer.alloc(16);
              buf.copy(iv, 0, sPos, sPos + 8);
              sPos += 8;
              const sampleSize = sampleSizes[j];

              if (sencFlags & 0x02) {
                const subCount = buf.readUInt16BE(sPos);
                sPos += 2;
                const ranges = [];
                let totalEnc = 0;
                let subCursor = mediaCursor;
                for (let k = 0; k < subCount; k++) {
                  const clearBytes = buf.readUInt16BE(sPos);
                  const encBytes = buf.readUInt32BE(sPos + 2);
                  sPos += 6;
                  subCursor += clearBytes;
                  if (encBytes > 0 && subCursor + encBytes <= buf.length) {
                    ranges.push({ start: subCursor, len: encBytes });
                    totalEnc += encBytes;
                  }
                  subCursor += encBytes;
                }

                if (totalEnc > 0) {
                  const decipher = crypto.createDecipheriv('aes-128-ctr', keyBuf, iv);
                  if (ranges.length === 1) {
                    const dec = decipher.update(buf.subarray(ranges[0].start, ranges[0].start + ranges[0].len));
                    dec.copy(buf, ranges[0].start);
                  } else {
                    const cipherBuf = Buffer.allocUnsafe(totalEnc);
                    let cOff = 0;
                    for (let r = 0; r < ranges.length; r++) {
                      buf.copy(cipherBuf, cOff, ranges[r].start, ranges[r].start + ranges[r].len);
                      cOff += ranges[r].len;
                    }
                    const dec = decipher.update(cipherBuf);
                    let pOff = 0;
                    for (let r = 0; r < ranges.length; r++) {
                      dec.copy(buf, ranges[r].start, pOff, pOff + ranges[r].len);
                      pOff += ranges[r].len;
                    }
                  }
                }
              } else if (sampleSize > 0 && mediaCursor + sampleSize <= buf.length) {
                const decipher = crypto.createDecipheriv('aes-128-ctr', keyBuf, iv);
                const decrypted = decipher.update(buf.subarray(mediaCursor, mediaCursor + sampleSize));
                decrypted.copy(buf, mediaCursor);
              }
              mediaCursor += sampleSize;
            }

            buf.write('free', senc.offset + 4, 'latin1');
            buf.fill(0, senc.offset + 8, senc.offset + senc.size);
          }
        }
        off += sz;
      }
    } catch (e) {
      console.warn('[provider] decryptSegment error:', e.message);
    }
    return buf;
  }

  sanitizeInit(buf) {
    if (!buf || buf.length < 32) return buf;
    try {
      let offset = 0;
      const boxes = [];
      while (offset < buf.length) {
        if (offset + 8 > buf.length) break;
        const size = buf.readUInt32BE(offset);
        const type = buf.toString('latin1', offset + 4, offset + 8);
        boxes.push({ type, offset, size, data: buf.slice(offset, offset + size) });
        offset += size;
      }

      const ftyp = boxes.find(b => b.type === 'ftyp');
      const moovBox = boxes.find(b => b.type === 'moov');
      if (!ftyp || !moovBox) return buf;

      const moovBuf = moovBox.data;
      let p = 8;
      const cleanSubBoxes = [];
      while (p < moovBuf.length) {
        if (p + 8 > moovBuf.length) break;
        const s = moovBuf.readUInt32BE(p);
        const t = moovBuf.toString('latin1', p + 4, p + 8);
        const boxData = moovBuf.slice(p, p + s);

        if (t === 'mvhd' || t === 'iods') {
          cleanSubBoxes.push(boxData);
        } else if (t === 'pssh') {
          if (s < 100) cleanSubBoxes.push(boxData); // keep cenc/widevine pssh, drop oversized PlayReady
        } else if (t === 'trak') {
          const hdlrIdx = boxData.indexOf(Buffer.from('hdlr'));
          if (hdlrIdx !== -1) {
            const subtype = boxData.toString('latin1', hdlrIdx + 12, hdlrIdx + 16);
            if (subtype === 'soun' || subtype === 'vide') {
              cleanSubBoxes.push(boxData); // Keep only sound or video tracks, drop rogue 'text' track
            }
          } else {
            cleanSubBoxes.push(boxData);
          }
        } else if (t === 'mvex') {
          // Keep only the first trex box
          if (s > 40) {
            const cleanMvex = Buffer.concat([
              Buffer.alloc(4),
              Buffer.from('mvex', 'latin1'),
              boxData.slice(8, 40)
            ]);
            cleanMvex.writeUInt32BE(cleanMvex.length, 0);
            cleanSubBoxes.push(cleanMvex);
          } else {
            cleanSubBoxes.push(boxData);
          }
        }
        p += s;
      }

      const newMoovContent = Buffer.concat(cleanSubBoxes);
      const newMoovHeader = Buffer.alloc(8);
      newMoovHeader.writeUInt32BE(newMoovContent.length + 8, 0);
      newMoovHeader.write('moov', 4, 'latin1');

      return Buffer.concat([ftyp.data, newMoovHeader, newMoovContent]);
    } catch (e) {
      console.warn(`[provider] sanitizeInit error:`, e.message);
      return buf;
    }
  }

  getChannels() {
    return AKAMAI_CHANNELS;
  }
}

module.exports = new StreamProvider();
