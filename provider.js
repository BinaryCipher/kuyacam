/**
 * Kuya Cam · Direct-from-Akamai Stream Provider (Phase 3 & Phase 4)
 * 
 * Features:
 * - Direct Akamai CDN live chunk streaming (absp-live.akamaized.net)
 * - HTTP Keep-Alive Connection Pooling (sub-30ms segment delivery)
 * - Zero-copy stream piping to HTTP sockets
 * - Multi-quality representation tuning (1080p, 720p, 480p, 360p)
 * - Cam 4 Init Sanitization: strips rogue text tracks & PlayReady PSSH
 * - Automatic Akamai Edge token discovery and rotation
 * - In-memory initialization segment caching
 * - Auto-recovery on stream stalls
 */

const https = require('https');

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

    // High-performance keep-alive agent pool for Akamai CDN
    this.agent = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 60000,
      maxSockets: 64,
      maxFreeSockets: 16,
      timeout: 10000
    });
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
   */
  async getManifest(rawAlias, srv = 's1', maxQuality = null) {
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

    return this.rewriteManifest(xml, alias, maxQuality);
  }

  rewriteManifest(xml, alias, maxQuality) {
    // Point all media and initialization URLs to our local chunk proxy: /stream/:alias/:filename
    // Robust against bare filenames, relative paths, or full CDN/worker URLs in upstream manifest
    let out = xml.replace(/media="([^"?]*\/)?([^"/\\?]+)(?:\?[^"]*)?"/g, `media="/stream/${alias}/$2"`);
    out = out.replace(/initialization="([^"?]*\/)?([^"/\\?]+)(?:\?[^"]*)?"/g, `initialization="/stream/${alias}/$2?v=clr2"`);

    // Remove any external BaseURL that could divert the browser
    out = out.replace(/<BaseURL>[^<]+<\/BaseURL>/gi, '');

    // For Cam 4: Strip PlayReady tags so Shaka Player strictly uses W3C ClearKey
    out = out.replace(/<ContentProtection[^>]+schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"[^>]*>[\s\S]*?<\/ContentProtection>/gi, '');
    out = out.replace(/<ContentProtection xmlns:mspr="urn:microsoft:playready"[^>]*>[\s\S]*?<\/ContentProtection>/gi, '');

    // For Cam 4: Strip phantom 480p representation which does not exist on Akamai (returns 404)
    if (alias === 'main') {
      out = out.replace(/<Representation[^>]+(?:height="480"|id="3")[^>]*>[\s\S]*?<\/Representation>/gi, '');
    }

    // Optional quality cap (e.g. max 720p if requested by user)
    if (maxQuality && (maxQuality === 720 || maxQuality === '720')) {
      out = out.replace(/<Representation[^>]+height="1080"[^>]*>[\s\S]*?<\/Representation>/gi, '');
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

    // Ensure active Akamai token
    let tokenEntry = this.tokenStore[alias];
    if (!tokenEntry || !tokenEntry.token || Date.now() > tokenEntry.expiresAt) {
      await this.getManifest(alias, 's1');
      tokenEntry = this.tokenStore[alias];
    }

    const chan = AKAMAI_CHANNELS[alias];
    const tokenQuery = tokenEntry?.token ? `?${tokenEntry.token}` : '';
    const akamaiUrl = `${chan.baseUrl}${filename}${tokenQuery}`;

    return new Promise((resolve, reject) => {
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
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
    if (res.headers['content-length']) resHeaders['Content-Length'] = res.headers['content-length'];
    if (res.headers['content-range']) resHeaders['Content-Range'] = res.headers['content-range'];
    if (res.headers['accept-ranges']) resHeaders['Accept-Ranges'] = res.headers['accept-ranges'];

    if (isInit) {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        // Sanitize Cam 4 inits: remove rogue text tracks and PlayReady PSSH
        if (alias === 'main') {
          buf = this.sanitizeInit(buf);
        }
        this.initCache.set(cacheKey, {
          buffer: buf,
          contentType: resHeaders['Content-Type'],
          length: buf.length
        });
        resHeaders['Content-Length'] = buf.length;
        resolve({ status: res.statusCode, headers: resHeaders, buffer: buf });
      });
      res.on('error', reject);
    } else if (alias === 'main') {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        buf = this.neutralizeSegmentPssh(buf);
        resHeaders['Content-Length'] = buf.length;
        resolve({ status: res.statusCode, headers: resHeaders, buffer: buf });
      });
      res.on('error', reject);
    } else {
      resolve({ status: res.statusCode, headers: resHeaders, stream: res });
    }
  }

  /**
   * Cam 4 Media Segment Neutralization:
   * Replaces oversized PlayReady PSSH boxes (>100 bytes) inside moof with standard dummy 'free' boxes.
   * Keeps the valid 63-byte W3C Common Encryption (cenc) PSSH intact.
   * Zero byte realignment needed: prevents Shaka Player BUFFER_READ_OUT_OF_BOUNDS (error 3000).
   */
  neutralizeSegmentPssh(buf) {
    if (!buf || buf.length < 16) return buf;
    try {
      let offset = 0;
      while (offset + 8 <= buf.length) {
        const size = buf.readUInt32BE(offset);
        if (size < 8 || offset + size > buf.length) break;
        const type = buf.toString('latin1', offset + 4, offset + 8);
        if (type === 'pssh' && size > 100) {
          buf.write('free', offset + 4, 'latin1');
        } else if (type === 'moof') {
          let p = offset + 8;
          const moofEnd = offset + size;
          while (p + 8 <= moofEnd) {
            const bsz = buf.readUInt32BE(p);
            if (bsz < 8 || p + bsz > moofEnd) break;
            const btp = buf.toString('latin1', p + 4, p + 8);
            if (btp === 'pssh' && bsz > 100) {
              buf.write('free', p + 4, 'latin1');
            }
            p += bsz;
          }
        }
        offset += size;
      }
    } catch (e) {
      console.warn('[provider] neutralizeSegmentPssh error:', e.message);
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
