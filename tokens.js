/**
 * Kuya Cam · Akamai Token Manager
 *
 * Phase 1: Persistent token store (tokens.json) — survives restarts, no code edits needed.
 * Phase 2: Parse pasted N_m3u8DL-RE commands / Akamai manifest URLs / raw hdntl tokens.
 * Phase 3: Expiry status reporting (valid / expiring / expired) for UI countdowns.
 * Phase 4: Background auto-refresh from the pbbcollab.com upstream manifest
 *          (works only while the upstream is on-air, 12:00 NN – 6:00 PM PHT).
 */

const fs = require('fs');
const path = require('path');

const TOKENS_FILE = process.env.KUYACAM_TOKENS_FILE || path.join(__dirname, 'tokens.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const AKAMAI_HEADERS = { 'User-Agent': UA, 'Referer': 'https://www.iwanttfc.com/', 'Origin': 'https://www.iwanttfc.com' };

const EXPIRING_MS = 2 * 60 * 60 * 1000;      // < 2h left => "expiring"
const AUTO_CHECK_MS = 5 * 60 * 1000;         // scheduler tick
const AUTO_RETRY_MS = 10 * 60 * 1000;        // min gap between auto attempts per channel
// Tokens live ~24h but upstream only serves 12NN–6PM PHT, so renew any time < 20h remain (i.e. every on-air day)
const AUTO_REFRESH_BELOW_MS = 20 * 60 * 60 * 1000;

function parseExp(str) {
  const m = String(str || '').match(/exp=(\d{9,})/);
  return m ? Number(m[1]) * 1000 : null;
}

function extractHdntl(str) {
  const m = String(str || '').match(/hdntl=[^&\s'"<]+/);
  return m ? m[0] : null;
}

function extractUserAgent(str) {
  const headers = /(?:^|\s)(?:-H|--header)\s+(?:"([^"]*)"|'([^']*)'|([^\s]+))/gi;
  let match;
  while ((match = headers.exec(String(str || '')))) {
    const header = match[1] ?? match[2] ?? match[3] ?? '';
    const userAgent = header.match(/^User-Agent\s*:\s*(.+)$/i);
    if (userAgent) return userAgent[1].trim();
  }
  return null;
}

class TokenManager {
  /**
   * @param {object} channels AKAMAI_CHANNELS map (alias -> { name, baseUrl, kid, key })
   * @param {object} seeds    alias -> full query-string params used when tokens.json is absent
   * @param {function} onKeyChange (alias, kid, key) => void
   */
  constructor(channels, seeds = {}, onKeyChange = () => {}) {
    this.channels = channels;
    this.onKeyChange = onKeyChange;
    this.onTokenChange = () => {};
    this.store = {};      // alias -> { token, params, expiresAt, updatedAt, source }
    this.auto = {};       // alias -> { lastAttempt, lastResult, lastSuccess }
    this.timer = null;

    const saved = this.load();
    // Pick the newest saved token to share with any newly added channel
    const newestSaved = saved?.tokens
      ? Object.values(saved.tokens)
          .filter(e => e && e.token)
          .sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0))[0] || null
      : null;

    let dirty = !saved;
    for (const alias of Object.keys(channels)) {
      const entry = saved?.tokens?.[alias];
      if (entry && entry.token) {
        this.store[alias] = entry;
      } else if (newestSaved) {
        this.store[alias] = { ...newestSaved, source: newestSaved.source || 'shared' };
        dirty = true;
      } else if (seeds[alias]) {
        this.store[alias] = this.makeEntry(seeds[alias], 'seed');
        dirty = true;
      }
      this.auto[alias] = { lastAttempt: 0, lastResult: null, lastSuccess: null };
    }
    // Re-apply any ClearKey overrides persisted from earlier pastes
    if (saved?.keys) {
      for (const [alias, k] of Object.entries(saved.keys)) {
        if (channels[alias] && k.kid && k.key) this.onKeyChange(alias, k.kid, k.key);
      }
    }
    this.keys = saved?.keys || {};
    if (dirty) this.save();
  }

  // ---------- Phase 1: persistence ----------
  load() {
    try {
      return JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
    } catch (e) {
      return null;
    }
  }

  save() {
    const data = { updatedAt: new Date().toISOString(), tokens: this.store, keys: this.keys || {} };
    try {
      fs.writeFileSync(TOKENS_FILE + '.tmp', JSON.stringify(data, null, 2));
      fs.renameSync(TOKENS_FILE + '.tmp', TOKENS_FILE);
    } catch (e) {
      console.error('[tokens] Failed to persist tokens.json:', e.message);
    }
  }

  makeEntry(params, source) {
    const token = extractHdntl(params);
    return {
      token,
      params: params.startsWith('hdntl=') || params.includes('&') ? params : token,
      expiresAt: parseExp(token) || (Date.now() + 3600000),
      updatedAt: Date.now(),
      source
    };
  }

  get(alias) { return this.store[alias] || null; }

  getParams(alias) {
    const e = this.store[alias];
    return e ? (e.params || e.token) : null;
  }

  getHeaders(alias, userAgent = null) {
    return { ...AKAMAI_HEADERS, 'User-Agent': userAgent || this.store[alias]?.userAgent || UA };
  }

  set(alias, params, source) {
    const entry = this.makeEntry(params, source);
    if (!entry.token) throw new Error('No hdntl token found');
    if (this.store[alias]?.userAgent) entry.userAgent = this.store[alias].userAgent;
    this.store[alias] = entry;
    this.save();
    this.onTokenChange(alias);
    return entry;
  }

  // ---------- Phase 2: input parsing ----------
  aliasFromUrl(u) {
    for (const [alias, ch] of Object.entries(this.channels)) {
      const slug = new URL(ch.baseUrl).pathname.replace(/\/+$/, '');
      if (u.pathname.replace(/\/manifest\.mpd$/i, '').replace(/\/+$/, '') === slug) return alias;
    }
    return null;
  }

  /**
   * Accepts: full N_m3u8DL-RE command, Akamai manifest URL, a bare query string, or a bare hdntl token.
   * Returns { alias, params, token, expiresAt, kid, key, userAgent } (alias may be null if undetectable).
   */
  parse(input, aliasHint = null) {
    const text = String(input || '').trim();
    if (!text) throw new Error('Nothing to parse — paste a command, URL, or hdntl token');

    let alias = null;
    let params = null;

    const urlMatch = text.match(/https?:\/\/[^\s'"]+/);
    if (urlMatch) {
      const u = new URL(urlMatch[0]);
      alias = this.aliasFromUrl(u);
      params = u.search.replace(/^\?/, '');
      if (!alias && !aliasHint) {
        throw new Error(`Unknown Akamai channel path: ${u.pathname}`);
      }
    } else {
      const qs = text.match(/hdntl=[^\s'"]+/);
      if (qs) params = qs[0];
    }

    const token = extractHdntl(params);
    if (!token) throw new Error('No hdntl=... token found in the pasted text');

    const keyMatch = text.match(/--key\s+['"]?([0-9a-f]{32}):([0-9a-f]{32})/i);
    const resolvedAlias = alias || (aliasHint && aliasHint !== '*' ? aliasHint : null);
    return {
      alias: resolvedAlias,
      detected: !!alias,
      params,
      token,
      expiresAt: parseExp(token),
      kid: keyMatch ? keyMatch[1].toLowerCase() : null,
      key: keyMatch ? keyMatch[2].toLowerCase() : null,
      userAgent: extractUserAgent(text)
    };
  }

  async validate(alias, params, userAgent = null) {
    const ch = this.channels[alias];
    if (!ch) return { ok: false, status: 0, message: `Unknown channel: ${alias}` };
    try {
      const res = await fetch(`${ch.baseUrl}manifest.mpd?${params}`, {
        headers: this.getHeaders(alias, userAgent),
        signal: AbortSignal.timeout(8000)
      });
      const body = await res.text();
      const isMpd = body.includes('<MPD');
      return { ok: res.ok && isMpd, status: res.status, message: res.ok ? (isMpd ? 'Manifest OK' : 'Response is not an MPD') : `Akamai HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, status: 0, message: e.message };
    }
  }

  /** Parse + validate + persist. When applyAll is true (or alias === '*'), applies the wildcard Akamai token to every camera while scoping any ClearKey strictly to the detected camera. */
  async apply(input, { alias: aliasHint = null, applyAll = false, force = false, source = 'manual' } = {}) {
    const isAll = applyAll || aliasHint === '*';
    const parsed = this.parse(input, isAll ? '*' : aliasHint);
    const validateAlias = parsed.alias || (isAll ? Object.keys(this.channels)[0] : null);
    if (!validateAlias || !this.channels[validateAlias]) {
      throw new Error('Could not determine which camera this token is for — choose one');
    }
    if (parsed.expiresAt && parsed.expiresAt < Date.now()) {
      throw new Error(`Token already expired at ${new Date(parsed.expiresAt).toISOString()}`);
    }

    const check = await this.validate(validateAlias, parsed.params, parsed.userAgent);
    if (!check.ok && !force) {
      const message = check.status === 403
        ? `Akamai refused access for ${validateAlias} (HTTP 403). Open the matching feed in iWant and confirm it plays, then try a fresh full manifest URL for that feed.`
        : `Akamai rejected this token for ${validateAlias} (${check.message})`;
      const err = new Error(message);
      err.validation = check;
      throw err;
    }

    // Scope ClearKey updates strictly to the specific camera it belongs to
    let keyChanged = false;
    let keyAlias = null;
    const keyTarget = isAll ? (parsed.detected ? parsed.alias : null) : validateAlias;
    if (parsed.kid && parsed.key && keyTarget && this.channels[keyTarget]) {
      const ch = this.channels[keyTarget];
      if (ch.kid !== parsed.kid || ch.key !== parsed.key) {
        this.keys[keyTarget] = { kid: parsed.kid, key: parsed.key };
        this.onKeyChange(keyTarget, parsed.kid, parsed.key);
        keyChanged = true;
        keyAlias = keyTarget;
      }
    }

    // Akamai accepts the same wildcard hdntl token (full query params) on every host/camera, so "all" means every camera
    const updatedAliases = isAll
      ? Object.keys(this.channels).filter(a => !this.channels[a].noToken)
      : [validateAlias];
    const entry = this.makeEntry(parsed.params, source);
    if (!entry.token) throw new Error('No hdntl token found');
    for (const a of updatedAliases) {
      this.store[a] = {
        ...entry,
        ...(parsed.userAgent || this.store[a]?.userAgent
          ? { userAgent: parsed.userAgent || this.store[a].userAgent }
          : {})
      };
    }
    this.save();
    for (const a of updatedAliases) {
      this.onTokenChange(a);
    }
    return { alias: validateAlias, updatedAliases, applyAll: isAll, entry, validation: check, keyChanged, keyAlias };
  }

  // ---------- Phase 3: status ----------
  statusOf(alias) {
    const ch = this.channels[alias];
    if (ch?.noToken) {
      return {
        alias,
        name: ch.name,
        endpoint: ch.baseUrl,
        noToken: true,
        status: 'valid',
        expiresAt: null,
        remainingMs: null,
        updatedAt: null,
        source: 'open (no token needed)',
        sessionId: null,
        auto: { lastAttempt: null, lastResult: null, lastSuccess: null }
      };
    }
    const e = this.store[alias];
    const now = Date.now();
    const remainingMs = e ? e.expiresAt - now : null;
    let status = 'missing';
    if (e) status = remainingMs <= 0 ? 'expired' : remainingMs < EXPIRING_MS ? 'expiring' : 'valid';
    const sid = e?.token?.match(/id=([0-9a-f-]+)/);
    return {
      alias,
      name: ch?.name,
      endpoint: ch?.baseUrl,
      noToken: false,
      status,
      expiresAt: e ? new Date(e.expiresAt).toISOString() : null,
      remainingMs,
      updatedAt: e?.updatedAt ? new Date(e.updatedAt).toISOString() : null,
      source: e?.source || null,
      sessionId: sid ? sid[1] : null,
      auto: {
        lastAttempt: this.auto[alias]?.lastAttempt ? new Date(this.auto[alias].lastAttempt).toISOString() : null,
        lastResult: this.auto[alias]?.lastResult || null,
        lastSuccess: this.auto[alias]?.lastSuccess ? new Date(this.auto[alias].lastSuccess).toISOString() : null
      }
    };
  }

  statusAll() {
    return Object.keys(this.channels).map(a => this.statusOf(a));
  }

  // ---------- Phase 4: background auto-refresh ----------
  async autoRefresh(alias, { force = false } = {}) {
    if (this.channels[alias]?.noToken) return { alias, skipped: true, reason: 'no token needed' };
    const st = this.auto[alias] || (this.auto[alias] = {});
    const e = this.store[alias];
    const remaining = e ? e.expiresAt - Date.now() : -1;

    if (!force) {
      if (remaining > AUTO_REFRESH_BELOW_MS) return { alias, skipped: true, reason: 'token still valid' };
      if (Date.now() - (st.lastAttempt || 0) < AUTO_RETRY_MS) return { alias, skipped: true, reason: 'retry backoff' };
    }
    st.lastAttempt = Date.now();

    // Upstream doesn't know every alias (e.g. all30), so fall back to the other channels as token sources
    const sources = [alias, ...Object.keys(this.channels).filter(a => a !== alias && !this.channels[a].noToken)];
    let token = null;
    let msg = 'no upstream source';
    try {
      for (const src of sources) {
        const res = await fetch(`https://pbbcollab.com/api/live/mpd/${src}.mpd?srv=s1`, {
          headers: { 'User-Agent': UA, 'Referer': 'https://pbbcollab.com/live' },
          signal: AbortSignal.timeout(8000)
        });
        const body = await res.text();
        if (res.ok) {
          token = extractHdntl(body);
          if (token) break;
          msg = 'upstream manifest contained no hdntl token';
          continue;
        }
        msg = `upstream HTTP ${res.status}`;
        let offAir = false;
        try {
          const j = JSON.parse(body);
          if (j.offAir) { offAir = true; msg = 'upstream off-air (cams air 12:00 NN – 6:00 PM PHT)'; }
          else if (j.message || j.error) msg = j.message || j.error;
        } catch (_) {}
        if (offAir) break; // off-air applies to every channel
      }

      if (!token) {
        st.lastResult = msg;
        return { alias, ok: false, message: msg };
      }
      const exp = parseExp(token);
      if (e && exp && exp <= e.expiresAt && remaining > 0) {
        st.lastResult = 'upstream token is not newer than current';
        return { alias, ok: false, message: st.lastResult };
      }

      const check = await this.validate(alias, token);
      if (!check.ok) {
        st.lastResult = `upstream token rejected by Akamai (${check.message})`;
        return { alias, ok: false, message: st.lastResult };
      }

      // A path-wide token (acl=/*) works for every camera, so share it like a manual "apply to all"
      const targets = /acl=(%2f|\/)\*/i.test(token)
        ? Object.keys(this.channels).filter(a => !this.channels[a].noToken && !((this.store[a]?.expiresAt || 0) >= exp))
        : [alias];
      for (const a of targets) {
        this.set(a, token, 'auto:pbbcollab');
        if (this.auto[a]) { this.auto[a].lastResult = 'refreshed'; this.auto[a].lastSuccess = Date.now(); }
      }
      st.lastResult = 'refreshed';
      st.lastSuccess = Date.now();
      console.log(`[tokens] Auto-refreshed ${targets.join(', ')} token, valid until ${new Date(exp).toISOString()}`);
      return { alias, ok: true, updatedAliases: targets, expiresAt: exp ? new Date(exp).toISOString() : null };
    } catch (err) {
      st.lastResult = `error: ${err.message}`;
      return { alias, ok: false, message: st.lastResult };
    }
  }

  async autoRefreshAll(opts = {}) {
    const out = [];
    for (const alias of Object.keys(this.channels)) out.push(await this.autoRefresh(alias, opts));
    return out;
  }

  startAuto() {
    if (this.timer) return;
    const tick = () => this.autoRefreshAll().catch(e => console.error('[tokens] auto tick failed:', e.message));
    setTimeout(tick, 5000);
    this.timer = setInterval(tick, AUTO_CHECK_MS);
    if (this.timer.unref) this.timer.unref();
  }
}

module.exports = { TokenManager, parseExp, extractHdntl, extractUserAgent, AKAMAI_HEADERS };
