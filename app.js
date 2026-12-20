/**
 * Kuya Cam · Multi-Cam Monitor Controller
 * Clean, lightweight, professional CCTV multi-camera player.
 * Native support for MPEG-DASH (.mpd) with ClearKey DRM (KID:KEY) using Google Shaka Player.
 * Swapped: Cam 1 & 4, Cam 2 & 3. Option to hide Cam 4.
 * Features: Video Zoom & Pan, Web Audio API Audio Boost (up to 300%).
 */

(() => {
  const DEFAULT_STATE = {
    layout: 'grid', // 'grid', 'top', 'side', 'duo', 'single'
    main: 0,        // Index of main camera (0-3)
    fit: 'contain', // 'contain' or 'cover'
    solo: true,     // Solo audio: unmuting one camera mutes the others
    hideCam4: false,// Option to hide Cam 4 (legacy compatibility)
    hiddenCams: [], // Indices of hidden cameras, e.g. [1, 3]
    globalBoost: 1.0,// Audio boost multiplier: 1.0, 1.5, 2.0, 3.0
    server: 's1'    // Active stream server: 's1', 's2', 's3', 's4'
  };

  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.protocol === 'file:';

  const store = {
    getState() {
      try { return JSON.parse(localStorage.getItem('kuyacam_state') || 'null'); } catch (e) { return null; }
    },
    setState(val) {
      try { localStorage.setItem('kuyacam_state', JSON.stringify(val)); } catch (e) {}
    },
    getCams() {
      try {
        return JSON.parse(localStorage.getItem('kuyacam_cams') || 'null');
      } catch (e) {
        return null;
      }
    },
    setCams(val) {
      try { localStorage.setItem('kuyacam_cams', JSON.stringify(val)); } catch (e) {}
    }
  };

  const state = Object.assign({}, DEFAULT_STATE, store.getState() || {});
  if (!Array.isArray(state.hiddenCams)) {
    state.hiddenCams = state.hideCam4 ? [3] : [];
  }
  const urlSrv = new URLSearchParams(window.location.search).get('srv') || new URLSearchParams(window.location.search).get('server');
  if (urlSrv && /^s[1-4]$/i.test(urlSrv)) {
    state.server = urlSrv.toLowerCase();
  } else if (!state.server || !/^s[1-4]$/.test(state.server)) {
    state.server = 's1';
  }
  let cams = store.getCams() || JSON.parse(JSON.stringify(window.DEFAULT_CAMS));
  // Purge any removed cameras (such as cam-5 / task) from cached state
  const validIds = new Set((window.DEFAULT_CAMS || []).map(c => c.id));
  cams = cams.filter(c => validIds.has(c.id));
  if (Array.isArray(window.DEFAULT_CAMS)) {
    window.DEFAULT_CAMS.forEach(defCam => {
      const exists = cams.some(c => c.id === defCam.id || c.alias === defCam.alias);
      if (!exists) {
        cams.push(JSON.parse(JSON.stringify(defCam)));
      }
    });
  }
  store.setCams(cams);
  if (state.main >= cams.length) state.main = 0;
  state.hiddenCams = (state.hiddenCams || []).filter(idx => idx < cams.length);

  const $ = selector => document.querySelector(selector);
  const $$ = selector => document.querySelectorAll(selector);

  const grid = $('#grid');
  const videoQuality = $('#videoQuality');
  const fallbackQuality = +new URLSearchParams(location.search).get('q') ||
    (matchMedia('(pointer: coarse)').matches ? 360 : 0);
  videoQuality.value = String(state.videoQuality ?? 0);
  const players = []; // Array of { player, video, tile, ready, err, cam, z: {s, x, y}, gainNode, boost }
  let audioCtx = null;

  // Web Audio Context Singleton
  function getAudioContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  // Toast Notification
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
  }

  // Philippine Standard Time Clock
  function updateClock() {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour12: false });
    const dateStr = now.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    
    const clockEl = $('#clock');
    const dateEl = $('#date');
    if (clockEl) clockEl.textContent = timeStr;
    if (dateEl) dateEl.textContent = dateStr;
  }
  setInterval(updateClock, 1000);
  updateClock();

  // Load Secure Stream Configuration from Vercel Serverless Function
  async function loadSecureStreams(passkey = '') {
    try {
      const keyToUse = passkey || sessionStorage.getItem('kuyacam_passkey') || '';
      // Key goes in a JSON body: headers reject non-Latin-1 chars and can be stripped by proxies/extensions
      const res = await fetch('/api/streams', keyToUse
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: keyToUse }) }
        : {});
      console.log('[auth] /api/streams status:', res.status, keyToUse ? '(with passkey)' : '(no passkey)');
      if (res.status === 401) {
        if (passkey) alert('Invalid passkey (server returned 401).');
        showAuthModal();
        return false;
      }
      if (res.ok) {
        const data = await res.json();
        if (data && data.cams && Array.isArray(data.cams) && data.cams.length > 0) {
          cams = data.cams;
          if (keyToUse) sessionStorage.setItem('kuyacam_passkey', keyToUse);
          hideAuthModal();
          return true;
        }
      }
    } catch (e) {
      console.error('[auth] /api/streams request failed:', e);
      if (passkey) alert('Could not reach /api/streams: ' + e.message);
    }
    // Graceful Fallback: If /api/streams returned 429 (rate-limited) or failed, fall back to DEFAULT_CAMS
    if ((!cams || !cams.length || !cams[0].key) && window.DEFAULT_CAMS) {
      cams = JSON.parse(JSON.stringify(window.DEFAULT_CAMS));
      hideAuthModal();
      return true;
    }
    return false;
  }

  function showAuthModal() {
    const modal = $('#authModal');
    if (modal) {
      modal.classList.remove('hidden');
      const input = $('#viewerPasskeyInput');
      if (input) { input.value = ''; input.focus(); }
    }
  }

  function hideAuthModal() {
    const modal = $('#authModal');
    if (modal) modal.classList.add('hidden');
    const err = $('#authErrorMsg');
    if (err) err.style.display = 'none';
  }

  function wireAuthEvents() {
    const submitBtn = $('#submitPasskeyBtn');
    const input = $('#viewerPasskeyInput');
    const err = $('#authErrorMsg');

    async function attemptUnlock() {
      const key = input ? input.value.trim() : '';
      console.log('[auth] Unlock clicked, passkey length:', key.length);
      if (!key) { alert('Please enter a passkey.'); return; }
      const success = await loadSecureStreams(key);
      console.log('[auth] Unlock result:', success ? 'granted' : 'denied');
      if (success) {
        toast('Access granted. Initializing streams...');
        buildTiles();
        applyLayout();
      } else {
        if (err) err.style.display = 'block';
      }
    }

    if (submitBtn) submitBtn.addEventListener('click', attemptUnlock);
    if (input) {
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') attemptUnlock();
      });
    }
  }

  // Detect if hosted on Vercel / Production and permanently remove Settings
  function checkVercelProduction() {
    // When hosted on Vercel or production: Settings is permanently disabled and removed
    if (!isLocal) {
      document.body.classList.add('is-prod');
      const settingsBtn = $('#settingsBtn');
      if (settingsBtn) settingsBtn.remove();
      const modal = $('#settingsModal');
      if (modal) modal.remove();
    }
  }

  // Initialize Player & Build Tiles
  async function init() {
    if (window.shaka) {
      shaka.polyfill.installAll();
    }

    // Hide Settings when hosted on Vercel / Cloudflare
    checkVercelProduction();

    // Try fetching secure stream config from API endpoint
    if (!isLocal) await loadSecureStreams();

    renderHeaderCamButtons();
    buildTiles();
    applyLayout();
    updateServerUI();
    wireHeaderEvents();
    wireKeyboard();
    wireAuthEvents();
  }

  function renderHeaderCamButtons() {
    const camGrp = $('#camGrp');
    const visGrp = $('#camVisGrp');
    if (camGrp) {
      camGrp.innerHTML = '<span class="lbl">Main</span>' + cams.map((cam, i) =>
        `<button data-cam="${i}" class="${i === state.main ? 'on' : ''} ${isCamHidden(i) ? 'dimmed' : ''}">${i + 1}</button>`
      ).join('');
    }
    if (visGrp) {
      visGrp.innerHTML = '<span class="lbl">Show</span>' + cams.map((cam, i) =>
        `<button data-vis-cam="${i}" class="${!isCamHidden(i) ? 'on' : 'dimmed'}" title="Toggle Cam ${cam.number} Visibility">${i + 1}</button>`
      ).join('');
    }
  }

  // Resolve stream URL for camera and active server (s1 - s4)
  function resolveStreamUrl(rawUrl, index) {
    const aliases = ['all', 'din', 'ext', 'main', 'all30', 'talk'];
    const alias = (cams[index] && cams[index].alias) || aliases[index] || 'all';
    let streamUrl = rawUrl || `/manifest/${alias}.mpd`;
    if (streamUrl.indexOf('pbbcollab.com') !== -1 || streamUrl.indexOf('pbbcollab.live') !== -1 || streamUrl.indexOf('akamaized.net') !== -1) {
      streamUrl = `/manifest/${alias}.mpd`;
    }
    const srv = state.server || 's1';
    if (streamUrl.indexOf('srv=') === -1) {
      streamUrl += (streamUrl.indexOf('?') === -1 ? '?' : '&') + `srv=${srv}`;
    } else {
      streamUrl = streamUrl.replace(/srv=s[1-4]/i, `srv=${srv}`);
    }
    return streamUrl;
  }

  async function setServer(srv) {
    const clean = String(srv || '').toLowerCase();
    if (!/^s[1-4]$/.test(clean)) return;
    if (state.server === clean) return;
    state.server = clean;
    store.setState(state);
    updateServerUI();
    toast(`Switched to Server ${clean.toUpperCase()}`);
    await reloadAllFeeds();
  }

  function updateServerUI() {
    $$('#serverGrp button').forEach(b => {
      b.classList.toggle('on', b.dataset.server === state.server);
    });
  }

  // Build the 4 Camera Surveillance Tiles
  function buildTiles() {
    grid.innerHTML = '';
    destroyPlayers();

    cams.forEach((cam, index) => {
      const tile = document.createElement('div');
      tile.className = `tile ${index === state.main ? 'main selected' : ''}`;
      tile.id = `tile-${index}`;
      tile.dataset.index = index;

      tile.innerHTML = `
        <div class="video-wrap">
          <video id="video-${index}" playsinline ${index === state.main ? '' : 'muted'} class="${state.fit === 'cover' ? 'fit-cover' : ''}"></video>
        </div>

        <div class="overlay-msg" id="loading-${index}">
          <b>CONNECTING CAM ${cam.number}</b>
          <span style="font-size:10px;">${cam.name}</span>
        </div>

        <div class="osd">
          <div class="l">
            <span class="dot"></span>
            <span class="camno">CAM ${cam.number}</span>
            <span class="camname">${cam.name}</span>
            <span class="badge live">LIVE</span>
            <span class="badge health health-good" id="health-badge-${index}">● OPTIMAL</span>
            <span class="badge token" id="token-badge-${index}" style="display:none;" title="Akamai token time remaining"></span>
            <span class="badge zoom" id="zoom-badge-${index}" style="display:none;">1.0×</span>
            <span class="badge boost" id="boost-badge-${index}" style="display:none;">BOOST 200%</span>
            ${cam.kid && cam.key ? '<span class="badge drm" title="ClearKey DRM Protected">DRM</span>' : ''}
          </div>
          <div class="r">
            <div id="stats-${index}" class="stats-telemetry"><span class="pill">CONNECTING</span></div>
            <small>${cam.description || ''}</small>
          </div>
        </div>

        <span class="muteflag" id="muteflag-${index}">MUTED</span>

        <div class="bar">
          <div class="grp">
            <button class="mute-btn" data-index="${index}">UNMUTE</button>
            <button class="solo-btn" data-index="${index}">SOLO</button>
            <button class="boost-btn" data-index="${index}" title="Toggle Audio Boost (1x / 1.5x / 2x / 3x)">⚡ 1x</button>
          </div>
          <div class="grp">
            <button class="zout-btn" data-index="${index}" title="Zoom out (−)">−</button>
            <button class="z0-btn" data-index="${index}" title="Reset zoom (Double click)">1.0×</button>
            <button class="zin-btn" data-index="${index}" title="Zoom in (+)">+</button>
            <button class="hide-tile-btn" data-index="${index}" title="Hide Cam ${cam.number}">HIDE</button>
            <button class="reload-btn" data-index="${index}" title="Reload Feed">↻</button>
            <button class="main-btn" data-index="${index}" title="Set as Main Camera">FOCUS</button>
          </div>
        </div>
      `;

      grid.appendChild(tile);

      // Click tile to select as main camera
      tile.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (tile.dragged) return; // Ignore selection if user was panning
        setMainCam(index);
      });

      // Initialize Player on this video
      const video = tile.querySelector('video');
      let player = null;

      if (window.shaka && shaka.Player.isBrowserSupported()) {
        player = new shaka.Player();
        player.addEventListener('trackschanged', () => {
          if (state.videoQuality && !isCamHidden(index)) applyVideoQuality(player);
        });
        player.getNetworkingEngine().registerRequestFilter((type, request) => {
          if (request.headers) {
            delete request.headers.Referer;
            delete request.headers.referer;
            delete request.headers.Origin;
            delete request.headers.origin;
          }
        });
        player.addEventListener('error', (event) => {
          const err = event.detail || {};
          console.error(`[SHAKA ERROR CAM ${index + 1}]:`, err);
          const statsEl = $(`#stats-${index}`);
          if (statsEl) statsEl.textContent = `ERR ${err.code}`;
          const loadingEl = $(`#loading-${index}`);
          if (loadingEl) {
            loadingEl.classList.remove('hidden');
            loadingEl.innerHTML = `<b style="color:#ff4444">SHAKA ${err.code}</b><span style="font-size:10px;margin-top:4px;">${err.message || JSON.stringify(err.data || '')}</span>`;
          }
        });
        video.addEventListener('error', () => {
          const vErr = video.error || {};
          console.error(`[VIDEO ERROR CAM ${index + 1}]:`, vErr);
          const statsEl = $(`#stats-${index}`);
          if (statsEl) statsEl.textContent = `V-ERR ${vErr.code}`;
        });
        player.attach(video);
      } else if (window.PBBStream) {
        const aliases = ['all', 'din', 'ext', 'main'];
        const pbbCams = cams.map((c, i) => {
          const defCam = (window.PBB_CAMERAS || []).find(d => d.id === i + 1);
          const alias = aliases[i] || 'all';
          return {
            id: i + 1,
            alias: alias,
            name: c.name,
            mpdUrl: resolveStreamUrl(c.url, i),
            keyId: c.kid || (defCam ? defCam.keyId : ''),
            key: c.key || (defCam ? defCam.key : '')
          };
        });
        player = new PBBStream({
          video,
          cameras: pbbCams,
          useConfiguredManifest: isLocal,
          server: state.server || 's1'
        });
      }

      players[index] = {
        player,
        video,
        tile,
        ready: false,
        err: false,
        cam,
        z: { s: 1.0, x: 0, y: 0 },
        gainNode: null,
        boost: state.globalBoost || 1.0
      };

      // Attach Zoom & Pan Handlers
      attachZoomAndPan(tile, index);

      loadStream(index);
    });

    // Append draggable layout dividers
    const sideDivider = document.createElement('div');
    sideDivider.id = 'sideDivider';
    sideDivider.title = 'Drag left/right to resize Side Layout (Double-click to reset)';
    grid.appendChild(sideDivider);

    const topDivider = document.createElement('div');
    topDivider.id = 'topDivider';
    topDivider.title = 'Drag up/down to resize Top Layout (Double-click to reset)';
    grid.appendChild(topDivider);

    wireDividerDrag();
    wireTileBarEvents();
    updateMuteUI();
    updateGlobalBoostUI();
    try { renderTokenBadges(); } catch (e) { /* token UI not initialised yet */ }
  }

  // Draggable Layout Dividers (Side & Top)
  function wireDividerDrag() {
    const sideDivider = $('#sideDivider');
    const topDivider = $('#topDivider');

    // Load saved split ratios
    const savedSideRatio = parseFloat(localStorage.getItem('kuyacam_side_ratio')) || 75;
    const savedTopRatio = parseFloat(localStorage.getItem('kuyacam_top_ratio')) || 72;
    grid.style.setProperty('--side-ratio', `${savedSideRatio}%`);
    grid.style.setProperty('--top-ratio', `${savedTopRatio}%`);

    // Vertical Divider for Side Layout
    if (sideDivider) {
      let isDraggingSide = false;

      sideDivider.addEventListener('pointerdown', e => {
        isDraggingSide = true;
        sideDivider.classList.add('dragging');
        try { sideDivider.setPointerCapture(e.pointerId); } catch {}
        document.body.style.cursor = 'col-resize';
      });

      const onPointerMoveSide = e => {
        if (!isDraggingSide) return;
        const gridRect = grid.getBoundingClientRect();
        const currentX = e.clientX - gridRect.left;
        let ratio = (currentX / gridRect.width) * 100;
        ratio = Math.max(30, Math.min(85, ratio));
        grid.style.setProperty('--side-ratio', `${ratio.toFixed(1)}%`);
      };

      const stopDragSide = e => {
        if (isDraggingSide) {
          isDraggingSide = false;
          sideDivider.classList.remove('dragging');
          document.body.style.cursor = '';
          try { sideDivider.releasePointerCapture(e.pointerId); } catch {}
          const finalRatio = parseFloat(grid.style.getPropertyValue('--side-ratio')) || 75;
          localStorage.setItem('kuyacam_side_ratio', finalRatio);
          toast(`Side Split: ${finalRatio.toFixed(0)}% / ${(100 - finalRatio).toFixed(0)}%`);
        }
      };

      sideDivider.addEventListener('pointermove', onPointerMoveSide);
      sideDivider.addEventListener('pointerup', stopDragSide);
      sideDivider.addEventListener('pointercancel', stopDragSide);
      window.addEventListener('pointermove', onPointerMoveSide);
      window.addEventListener('pointerup', stopDragSide);

      // Double-click to reset side ratio to 75%
      sideDivider.addEventListener('dblclick', () => {
        grid.style.setProperty('--side-ratio', '75%');
        localStorage.setItem('kuyacam_side_ratio', 75);
        toast('Side Split Reset: 75% / 25%');
      });
    }

    // Horizontal Divider for Top Layout
    if (topDivider) {
      let isDraggingTop = false;

      topDivider.addEventListener('pointerdown', e => {
        isDraggingTop = true;
        topDivider.classList.add('dragging');
        try { topDivider.setPointerCapture(e.pointerId); } catch {}
        document.body.style.cursor = 'row-resize';
      });

      const onPointerMoveTop = e => {
        if (!isDraggingTop) return;
        const gridRect = grid.getBoundingClientRect();
        const currentY = e.clientY - gridRect.top;
        let ratio = (currentY / gridRect.height) * 100;
        ratio = Math.max(30, Math.min(85, ratio));
        grid.style.setProperty('--top-ratio', `${ratio.toFixed(1)}%`);
      };

      const stopDragTop = e => {
        if (isDraggingTop) {
          isDraggingTop = false;
          topDivider.classList.remove('dragging');
          document.body.style.cursor = '';
          try { topDivider.releasePointerCapture(e.pointerId); } catch {}
          const finalRatio = parseFloat(grid.style.getPropertyValue('--top-ratio')) || 72;
          localStorage.setItem('kuyacam_top_ratio', finalRatio);
          toast(`Top Split: ${finalRatio.toFixed(0)}% / ${(100 - finalRatio).toFixed(0)}%`);
        }
      };

      topDivider.addEventListener('pointermove', onPointerMoveTop);
      topDivider.addEventListener('pointerup', stopDragTop);
      topDivider.addEventListener('pointercancel', stopDragTop);
      window.addEventListener('pointermove', onPointerMoveTop);
      window.addEventListener('pointerup', stopDragTop);

      // Double-click to reset top ratio to 72%
      topDivider.addEventListener('dblclick', () => {
        grid.style.setProperty('--top-ratio', '72%');
        localStorage.setItem('kuyacam_top_ratio', 72);
        toast('Top Split Reset: 72% / 28%');
      });
    }
  }

  // Zoom & Pan Handler Attachment
  function attachZoomAndPan(tile, index) {
    const p = players[index];
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    // Mouse Wheel Zoom centered on cursor
    tile.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = tile.getBoundingClientRect();
      const relX = e.clientX - rect.left - rect.width / 2;
      const relY = e.clientY - rect.top - rect.height / 2;
      const factor = e.deltaY < 0 ? 1.2 : 0.83;
      zoomAt(index, p.z.s * factor, relX, relY);
    }, { passive: false });

    // Pointer Drag to Pan (when zoomed)
    // Pinch to zoom: track active touch pointers
    const pts = new Map();
    let pinch = null;
    const pinchDist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };

    tile.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      tile.dragged = false;
      if (e.pointerType === 'touch') {
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { tile.setPointerCapture(e.pointerId); } catch {}
        if (pts.size === 2) { pinch = { d0: pinchDist(), s0: p.z.s }; isDragging = false; tile.dragged = true; tile.classList.add('panning'); return; }
      }
      if (p.z.s > 1.01) {
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        origX = p.z.x;
        origY = p.z.y;
        try { tile.setPointerCapture(e.pointerId); } catch {}
        tile.classList.add('panning');
      }
    });

    tile.addEventListener('pointermove', e => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()], r = tile.getBoundingClientRect();
        zoomAt(index, pinch.s0 * pinchDist() / pinch.d0, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2);
        return;
      }
      if (isDragging && p.z.s > 1.01) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          tile.dragged = true;
        }
        p.z.x = origX + dx;
        p.z.y = origY + dy;
        applyZoom(p);
      }
    });

    const endDrag = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2 && pinch) { pinch = null; tile.classList.remove('panning'); }
      if (isDragging) {
        isDragging = false;
        tile.classList.remove('panning');
        try { tile.releasePointerCapture(e.pointerId); } catch {}
      }
    };

    tile.addEventListener('pointerup', endDrag);
    tile.addEventListener('pointercancel', endDrag);

    // Double-click toggle: zoom 2x or reset
    tile.addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      if (p.z.s > 1.01) {
        zoomReset(index);
        toast(`Cam ${cams[index].number} zoom reset`);
      } else {
        const rect = tile.getBoundingClientRect();
        const relX = e.clientX - rect.left - rect.width / 2;
        const relY = e.clientY - rect.top - rect.height / 2;
        zoomAt(index, 2.0, relX, relY);
        toast(`Cam ${cams[index].number} zoomed 2.0×`);
      }
    });
  }

  // Zoom Core Functions
  function zoomAt(index, newScale, relX = 0, relY = 0) {
    const p = players[index];
    if (!p) return;
    const oldScale = p.z.s;
    const s = Math.max(1.0, Math.min(6.0, newScale));

    if (s <= 1.01) {
      p.z.s = 1.0;
      p.z.x = 0;
      p.z.y = 0;
    } else {
      p.z.x = relX - (relX - p.z.x) * (s / oldScale);
      p.z.y = relY - (relY - p.z.y) * (s / oldScale);
      p.z.s = s;
    }
    applyZoom(p);
  }

  function zoomBy(index, factor) {
    const p = players[index];
    if (!p) return;
    zoomAt(index, p.z.s * factor, 0, 0);
  }

  function zoomReset(index) {
    const p = players[index];
    if (!p) return;
    p.z = { s: 1.0, x: 0, y: 0 };
    applyZoom(p);
  }

  // Wheel/pointermove fire far faster than the screen refreshes; render at most once per frame
  function applyZoom(p) {
    if (p.zRaf) return;
    p.zRaf = requestAnimationFrame(() => { p.zRaf = 0; renderZoom(p); });
  }

  function renderZoom(p) {
    const video = p.video;
    const tile = p.tile;
    if (!video || !tile) return;

    if (p.z.s <= 1.01) {
      p.z.s = 1.0;
      p.z.x = 0;
      p.z.y = 0;
      video.style.transform = '';
      tile.classList.remove('zoomed');
    } else {
      // Constrain panning within boundary
      const rect = tile.getBoundingClientRect();
      const maxX = (rect.width * (p.z.s - 1)) / 2;
      const maxY = (rect.height * (p.z.s - 1)) / 2;
      p.z.x = Math.max(-maxX, Math.min(maxX, p.z.x));
      p.z.y = Math.max(-maxY, Math.min(maxY, p.z.y));

      video.style.transform = `translate(${p.z.x}px, ${p.z.y}px) scale(${p.z.s})`;
      tile.classList.add('zoomed');
    }

    // Update tile bar zoom button and OSD badge
    const z0Btn = tile.querySelector('.z0-btn');
    const zoomBadge = tile.querySelector(`#zoom-badge-${p.cam.index}`);

    if (z0Btn) {
      z0Btn.textContent = `${p.z.s.toFixed(1)}×`;
      z0Btn.classList.toggle('on', p.z.s > 1.01);
    }
    if (zoomBadge) {
      if (p.z.s > 1.01) {
        zoomBadge.textContent = `${p.z.s.toFixed(1)}×`;
        zoomBadge.style.display = 'inline-block';
      } else {
        zoomBadge.style.display = 'none';
      }
    }

    // If main camera, update header zoom button
    if (p.cam.index === state.main) {
      const headerZoomResetBtn = $('#zoomResetBtn');
      if (headerZoomResetBtn) {
        headerZoomResetBtn.textContent = `${p.z.s.toFixed(1)}×`;
        headerZoomResetBtn.classList.toggle('on', p.z.s > 1.01);
      }
    }
  }

  // Audio Boost Core Functions (Web Audio API: 1x, 3x, 6x, 10x)
  function getNextBoost(current) {
    if (current < 2.9) return 3.0;
    if (current < 5.9) return 6.0;
    if (current < 9.9) return 10.0;
    return 1.0;
  }

  function applyAudioBoost(p, factor) {
    p.boost = factor;
    try {
      const ctx = getAudioContext();
      if (ctx && !p.gainNode && p.video) {
        const source = ctx.createMediaElementSource(p.video);
        const gainNode = ctx.createGain();
        
        // Dynamics compressor acts as a soft limiter to prevent distortion at 6x and 10x
        if (!p.compressor) {
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.setValueAtTime(-6, ctx.currentTime);
          compressor.ratio.setValueAtTime(12, ctx.currentTime);
          compressor.attack.setValueAtTime(0.003, ctx.currentTime);
          compressor.release.setValueAtTime(0.25, ctx.currentTime);
          p.compressor = compressor;
        }
        
        source.connect(gainNode);
        gainNode.connect(p.compressor);
        p.compressor.connect(ctx.destination);
        p.gainNode = gainNode;

        // Audio is routed through Web Audio, so volume/mute set outside our UI (PiP window, media keys)
        // only change the element; mirror them into the gain node and keep tiles + solo in sync.
        p.video.addEventListener('volumechange', () => {
          getAudioContext();
          if (p.gainNode) p.gainNode.gain.value = (p.video.muted ? 0 : p.video.volume) * (p.boost || 1);
          if (state.solo && !p.video.muted) {
            players.forEach(o => { if (o && o !== p && o.video && !o.video.muted) o.video.muted = true; });
          }
          updateMuteUI();
        });
      }
      if (p.gainNode) {
        p.gainNode.gain.value = (p.video.muted ? 0 : p.video.volume) * factor;
      }
    } catch (err) {
      console.warn('Audio boost WebAudio node notice:', err);
    }

    // Update tile boost button and badge
    const boostBtn = p.tile.querySelector('.boost-btn');
    const boostBadge = p.tile.querySelector(`#boost-badge-${p.cam.index}`);

    if (boostBtn) {
      boostBtn.textContent = `⚡ ${factor}x`;
      boostBtn.classList.toggle('boosted', factor > 1.0);
    }
    if (boostBadge) {
      if (factor > 1.0) {
        boostBadge.textContent = `⚡ ${factor}x BOOST`;
        boostBadge.style.display = 'inline-block';
      } else {
        boostBadge.style.display = 'none';
      }
    }
  }

  function cycleCamBoost(index) {
    const p = players[index];
    if (!p) return;
    const current = p.boost || 1.0;
    const next = getNextBoost(current);

    applyAudioBoost(p, next);
    toast(`Cam ${cams[index].number} Volume Boost: ${next}x ${next === 10 ? '(Max)' : ''}`);
  }

  function cycleGlobalBoost() {
    const next = getNextBoost(state.globalBoost || 1.0);
    state.globalBoost = next;
    store.setState(state);

    players.forEach(p => {
      if (p) applyAudioBoost(p, next);
    });

    updateGlobalBoostUI();
    toast(`Global Volume Boost: ${next}x ${next === 10 ? '(Max)' : ''}`);
  }

  function updateGlobalBoostUI() {
    const btn = $('#globalBoostBtn');
    if (!btn) return;
    btn.textContent = `⚡ ${state.globalBoost}x`;
    btn.classList.toggle('boosted', state.globalBoost > 1.0);
  }

  // Configure and Load Video Feed
  function applyVideoQuality(player) {
    const requestedHeight = state.videoQuality;
    if (!requestedHeight) {
      player.configure('abr.enabled', true);
      return;
    }

    const tracks = player.getVariantTracks().filter(track => track.height > 0);
    if (!tracks.length) return;

    const availableHeights = tracks.map(track => track.height);
    const heightsWithinLimit = availableHeights.filter(height => height <= requestedHeight);
    const height = heightsWithinLimit.length ? Math.max(...heightsWithinLimit) : Math.min(...availableHeights);
    const active = tracks.find(track => track.active);
    const candidates = tracks.filter(track => track.height === height);
    const sameAudio = active?.audioId == null ? [] : candidates.filter(track => track.audioId === active.audioId);
    const track = (sameAudio.length ? sameAudio : candidates).reduce((best, candidate) =>
      candidate.bandwidth > best.bandwidth ? candidate : best
    );

    player.configure('abr.enabled', false);
    if (!track.active) player.selectVariantTrack(track, true);
  }

  async function loadStream(index) {
    const p = players[index];
    if (!p || isCamHidden(index)) return; // hidden by the user: don't connect; toggleCam loads it on unhide

    const cam = cams[index];
    const loadingEl = $(`#loading-${index}`);
    const statsEl = $(`#stats-${index}`);

    if (loadingEl) loadingEl.classList.remove('hidden');
    p.lastReload = Date.now(); // watchdog cooldown starts at every (re)load

    if (!cam.url || !cam.key) {
      if (loadingEl) {
        loadingEl.innerHTML = `
          <b style="color:var(--dim);">CAM ${cam.number} WAITING</b>
          <span style="font-size:10px;margin-top:4px;">Unlock with passkey to view</span>
        `;
      }
      return;
    }

    try {
      if (window.PBBStream && p.player instanceof PBBStream) {
        // Update PBBStream cameras config with active server
        p.player.server = state.server || 's1';
        p.player.quality = state.videoQuality ?? fallbackQuality;
        const aliases = ['all', 'din', 'ext', 'main'];
        p.player.cameras = cams.map((c, i) => {
          const defCam = (window.PBB_CAMERAS || []).find(d => d.id === i + 1);
          const isOldKey = c.key === "0c5ed4f9db9d4ee61bbc91b3a51ef8b5";
          const alias = aliases[i] || 'all';
          return {
            id: i + 1,
            alias: alias,
            name: c.name,
            mpdUrl: resolveStreamUrl(c.url, i),
            keyId: (isOldKey || !c.kid) && defCam ? defCam.keyId : c.kid,
            key: (isOldKey || !c.key) && defCam ? defCam.key : c.key
          };
        });
        await p.player.start(index + 1, state.server || 's1');
        p.ready = true;
        p.err = false; p.fails = 0;
        if (loadingEl) loadingEl.classList.add('hidden');
      } else if (p.player && p.player.load) {
        // ClearKey DRM configuration for Shaka
        const allClearKeys = {
          "b75e0a8315d0499b834c00a3d5b91935": "39876c3c4f32a11dee56078febbb67dd",
          "b75e0a83-15d0-499b-834c-00a3d5b91935": "39876c3c4f32a11dee56078febbb67dd",
          "ea6588d030c94ca89925ac0c49974430": "3e6de4afee1eff8e14f9506b76ac9ee6",
          "ea6588d0-30c9-4ca8-9925-ac0c49974430": "3e6de4afee1eff8e14f9506b76ac9ee6",
          "b750a40736a24e60b5a4f256208b92c5": "af07292597f692726dcac2bd297ddf8e",
          "b750a407-36a2-4e60-b5a4-f256208b92c5": "af07292597f692726dcac2bd297ddf8e",
          "1044e7ece2d741bcafe80d8613da104f": "f5e17f169ff05ea40c5d3f065f523942",
          "1044e7ec-e2d7-41bc-afe8-0d8613da104f": "f5e17f169ff05ea40c5d3f065f523942"
        };
        if (cam.kid && cam.key) {
          const cleanKid = cam.kid.trim().replace(/[^a-fA-F0-9]/g, '').toLowerCase();
          const cleanKey = cam.key.trim().replace(/[^a-fA-F0-9]/g, '').toLowerCase();
          if (cleanKid && cleanKey) {
            allClearKeys[cleanKid] = cleanKey;
            allClearKeys[cleanKid.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5")] = cleanKey;
          }
        }

        // Load MPEG-DASH (.mpd) or HLS with server option
        const targetUrl = resolveStreamUrl(cam.url, index);
        const isLocalDecrypted = targetUrl.startsWith('/') || targetUrl.includes('/manifest/');

        const playerConfig = {
          streaming: {
            bufferingGoal: 4,
            rebufferingGoal: 1,
            bufferBehind: 8,
            stallEnabled: false,
            safeSeekOffset: 2,
            inaccurateManifestTolerance: 0.5,
            retryParameters: { maxAttempts: 5, baseDelay: 400, backoffFactor: 1.5, timeout: 10000 }
          },
          manifest: {
            defaultPresentationDelay: 10,
            dash: {
              autoCorrectDrift: true,
              ignoreMinBufferTime: true
            },
            retryParameters: { maxAttempts: 5, baseDelay: 400 }
          },
          abr: {
            enabled: true,
            defaultBandwidthEstimate: 6000000,
            useNetworkInformation: true
          }
        };

        // When using local Server-Side Decryption Relay, do NOT configure EME ClearKeys.
        // This ensures the browser never binds MediaKeys to the <video> element, allowing
        // 2D Canvas ctx.drawImage to capture genuine unencrypted video frames without DRM black zeroing!
        if (!isLocalDecrypted && Object.keys(allClearKeys).length > 0) {
          playerConfig.drm = {
            preferredKeySystems: ["org.w3.clearkey"],
            clearKeys: allClearKeys,
            retryParameters: { maxAttempts: 5, baseDelay: 500, backoffFactor: 1.5 }
          };
        }

        p.player.configure(playerConfig);

        const mimeType = (targetUrl.includes('.mpd') || targetUrl.includes('manifest')) ? 'application/dash+xml' : undefined;
        await p.player.load(targetUrl, null, mimeType);
        applyVideoQuality(p.player);
        p.ready = true;
        p.err = false; p.fails = 0;
        if (loadingEl) loadingEl.classList.add('hidden');
      }

      // Attempt Play
      p.video.muted = state.solo ? (index !== state.main) : p.video.muted;
      try {
        await p.video.play();
      } catch (playErr) {
        p.video.muted = true;
        await p.video.play();
      }

      // Apply initial audio boost
      applyAudioBoost(p, p.boost || state.globalBoost || 1.0);

      // Track resolution on playing & dynamic quality change
      const updateResBadge = () => {
        if (loadingEl) loadingEl.classList.add('hidden');
        if (statsEl && p.video.videoHeight) {
          statsEl.textContent = `${p.video.videoHeight}p`;
        }
      };
      p.video.addEventListener('playing', updateResBadge);
      p.video.addEventListener('resize', updateResBadge);

    } catch (e) {
      console.error(`Camera ${cam.number} load error:`, e);
      p.err = true;
      if (loadingEl) {
        loadingEl.innerHTML = `
          <b style="color:var(--live);">CAM ${cam.number} OFFLINE</b>
          <span style="font-size:10px;margin-top:4px;">${e?.message || 'Auto-reconnecting...'}</span>
        `;
      }
      // Offline cams are auto-hidden: retry fast a few times, then check quietly once a minute
      p.fails = (p.fails || 0) + 1;
      setTimeout(() => {
        if (p.err && players[index] === p) loadStream(index);
      }, p.fails <= 3 ? 3000 : 60000);
    }
  }

  // Auto-reload watchdog: reloads a cam that stays black, frozen, or offline for ~15s
  const WATCH_MS = 5000, BAD_CHECKS = 3, RELOAD_COOLDOWN_MS = 20000;
  const probe = document.createElement('canvas');
  probe.width = 16; probe.height = 9;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });

  function isBlackFrame(video) {
    try {
      probeCtx.drawImage(video, 0, 0, 16, 9);
      const d = probeCtx.getImageData(0, 0, 16, 9).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
      return sum / (d.length / 4 * 3) < 10; // average brightness under 10/255
    } catch (e) {
      return null; // canvas unreadable: can't tell
    }
  }

  function watchdog() {
    if (document.hidden) return; // background tabs are throttled, would look frozen
    players.forEach((p, i) => {
      // Hidden or offline cams are left to loadStream's own retry; no watchdog reloads or toasts for them
      if (!p || !p.video || p.err || isCamHidden(i) || Date.now() - (p.lastReload || 0) < RELOAD_COOLDOWN_MS) return;
      const v = p.video;
      const frozen = p.ready && !v.paused && v.currentTime === p.lastTime;
      p.lastTime = v.currentTime;
      const black = p.ready && v.readyState >= 2 ? isBlackFrame(v) : null;
      if (black === false) p.seenPicture = true;
      // Trust "black" only after this canvas has shown a real picture (DRM may always read black)
      const reason = p.err ? 'offline' : frozen ? 'frozen' : (black && p.seenPicture) ? 'black' : '';
      p.badChecks = reason ? (p.badChecks || 0) + 1 : 0;
      if (p.badChecks >= BAD_CHECKS) {
        p.badChecks = 0;
        console.log(`[watchdog] Cam ${cams[i].number} ${reason}, auto-reloading`);
        toast(`Cam ${cams[i].number} ${reason}, auto-reloading...`);
        loadStream(i);
      }
    });
  }
  setInterval(watchdog, WATCH_MS);

  // Phase 5: Real-Time Stream Health & Telemetry Engine
  function updateTelemetry() {
    let liveCamsCount = 0;
    players.forEach((p, index) => {
      if (!p || !p.video) return;
      const v = p.video;
      const statsEl = $(`#stats-${index}`);
      const healthBadge = $(`#health-badge-${index}`);

      if (!p.ready || p.err || v.readyState === 0) {
        if (healthBadge) {
          healthBadge.className = 'badge health health-bad';
          healthBadge.textContent = '✖ OFFLINE';
        }
        if (statsEl) statsEl.innerHTML = '<span class="pill">CONNECTING</span>';
        return;
      }

      // Calculate real-time forward buffer cushion
      let bufAhead = 0;
      const ct = v.currentTime;
      if (v.buffered && v.buffered.length > 0) {
        for (let b = 0; b < v.buffered.length; b++) {
          if (v.buffered.start(b) <= ct + 0.25 && ct <= v.buffered.end(b)) {
            bufAhead = Math.max(0, v.buffered.end(b) - ct);
            break;
          }
        }
      }

      const isPaused = v.paused;
      const isBuffering = v.readyState < 3 && !isPaused;
      const isHealthy = bufAhead >= 3.0 && !isBuffering && !isPaused;

      if (!isPaused && v.readyState >= 2 && !p.err) {
        liveCamsCount++;
      }

      if (healthBadge) {
        if (isBuffering || bufAhead < 2.0) {
          healthBadge.className = 'badge health health-warn';
          healthBadge.textContent = '▲ BUFFERING';
        } else if (isHealthy) {
          healthBadge.className = 'badge health health-good';
          healthBadge.textContent = '● OPTIMAL';
        } else {
          healthBadge.className = 'badge health health-warn';
          healthBadge.textContent = '● CATCHING UP';
        }
      }

      if (statsEl) {
        const height = v.videoHeight || 1080;
        let bitrateStr = '';
        let dropsStr = '';
        if (p.player && p.player.getStats) {
          try {
            const shakaStats = p.player.getStats();
            if (shakaStats && shakaStats.streamBandwidth) {
              bitrateStr = `<span class="pill bitrate">${(shakaStats.streamBandwidth / 1000000).toFixed(1)}M</span>`;
            }
            if (shakaStats && shakaStats.droppedFrames > 0) {
              dropsStr = `<span class="pill drops" title="Dropped frames">-${shakaStats.droppedFrames}</span>`;
            }
          } catch {}
        }

        const bufColor = bufAhead >= 4 ? '#34d399' : bufAhead >= 2 ? '#fde047' : '#f87171';
        statsEl.innerHTML = `
          <span class="pill res">${height}p</span>
          <span class="pill buf" style="color:${bufColor}">${bufAhead.toFixed(1)}s buf</span>
          ${bitrateStr}
          ${dropsStr}
        `;
      }
    });

    // Update global header health tag
    const headerHealthTag = $('#systemHealthTag');
    if (headerHealthTag) {
      headerHealthTag.textContent = `● ${liveCamsCount}/${cams.length} LIVE`;
      headerHealthTag.className = 'tag health-tag' + (liveCamsCount === cams.length ? '' : liveCamsCount > 0 ? ' warning' : ' danger');
    }
  }
  let offlineKey = '';
  setInterval(() => {
    updateTelemetry();
    // Re-layout only when some cam flips between online and offline
    const key = players.map(p => (p?.err ? 1 : 0)).join('');
    if (key !== offlineKey) { offlineKey = key; applyLayout(); }
  }, 1000);

  // Returning to a background tab: timers were throttled, so playback is stalled or far behind live.
  // Only fix a playhead that fell outside the buffer; never seek toward the live end, that drains the cushion.
  function resyncToLive() {
    players.forEach(p => {
      const v = p?.video;
      if (!v || v.paused || !v.buffered.length) return;
      const last = v.buffered.length - 1;
      if (v.currentTime < v.buffered.start(last) || v.currentTime > v.buffered.end(last) + 1) {
        try { v.currentTime = v.buffered.start(last); } catch {}
      }
      if (v.readyState < 3) v.play().catch(() => {});
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    resyncToLive();
    setTimeout(resyncToLive, 3000); // again after the engine has caught up its buffer
  });

  async function reloadAllFeeds() {
    toast('Reloading all feeds...');
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p && p.player && p.player.stop) await p.player.stop().catch(() => {});
      loadStream(i);
    }
  }

  // Destroy all active player instances safely
  function destroyPlayers() {
    players.forEach(p => {
      if (p && p.player) {
        if (p.player.stop) p.player.stop().catch(() => {});
        else if (p.player.destroy) p.player.destroy().catch(() => {});
      }
    });
    players.length = 0;
  }

  // Individual camera visibility helpers
  function isCamHidden(index) {
    return Array.isArray(state.hiddenCams) && state.hiddenCams.includes(index);
  }

  function toggleCam(index) {
    if (!Array.isArray(state.hiddenCams)) state.hiddenCams = [];
    const isHidden = state.hiddenCams.includes(index);
    if (isHidden) {
      // Unhide
      state.hiddenCams = state.hiddenCams.filter(i => i !== index);
      if (index === 3) state.hideCam4 = false;
      const p = players[index];
      if (p) loadStream(index); // may never have loaded if it was hidden at startup
      toast(`Cam ${cams[index]?.number || (index + 1)} Visible`);
    } else {
      // Prevent hiding all cameras
      const visibleCount = cams.filter((_, i) => !state.hiddenCams.includes(i)).length;
      if (visibleCount <= 1) {
        toast('At least one camera must remain visible');
        return;
      }
      state.hiddenCams.push(index);
      if (index === 3) state.hideCam4 = true;
      const p = players[index];
      if (p) {
        if (p.video) p.video.muted = true;
        if (p.player && p.player.stop) p.player.stop().catch(() => {});
      }
      // If hiding the main camera, pick the next available visible camera
      if (state.main === index) {
        const nextVis = cams.findIndex((_, i) => !state.hiddenCams.includes(i));
        if (nextVis !== -1) state.main = nextVis;
      }
      toast(`Cam ${cams[index]?.number || (index + 1)} Hidden`);
    }
    store.setState(state);
    applyLayout();
  }

  function toggleCam4() {
    toggleCam(3);
  }

  // Layout switcher: 'grid', 'top', 'side', 'duo', 'single'
  function applyLayout() {
    const userHidden = Array.isArray(state.hiddenCams) ? state.hiddenCams : [];
    // Offline cams drop out of the grid but aren't saved as hidden; loadStream keeps retrying and they return on reconnect
    let hidden = userHidden.concat(cams.map((_, i) => i).filter(i => !userHidden.includes(i) && players[i]?.err));
    if (hidden.length >= cams.length) hidden = userHidden; // everything offline: show the OFFLINE tiles rather than a blank page
    const visibleCount = cams.filter((_, idx) => !hidden.includes(idx)).length;
    const isCam4Hidden = userHidden.includes(3);
    const mainIdx = hidden.includes(state.main) ? cams.findIndex((_, i) => !hidden.includes(i)) : state.main;

    grid.className = `layout-${state.layout} cams-${cams.length} vis-${visibleCount} ${isCam4Hidden ? 'hide-cam4' : ''}`;

    // Highlight active layout button
    $$('#layoutGrp button').forEach(b => {
      b.classList.toggle('on', b.dataset.layout === state.layout);
    });

    // Update Cam Show/Hide buttons in header
    $$('#camVisGrp button').forEach(b => {
      const idx = +b.dataset.visCam;
      const isHidden = userHidden.includes(idx);
      b.classList.toggle('on', !isHidden);
      b.classList.toggle('dimmed', isHidden);
      b.title = isHidden ? `Show Cam ${cams[idx]?.number || (idx + 1)}` : `Hide Cam ${cams[idx]?.number || (idx + 1)}`;
    });

    // Update Cam Main selector buttons in header
    $$('#camGrp button').forEach(b => {
      const idx = +b.dataset.cam;
      const isHidden = userHidden.includes(idx);
      b.classList.toggle('on', idx === state.main);
      b.classList.toggle('dimmed', isHidden);
    });

    // Update Cam 4 toggle button in header if present
    const toggleCam4Btn = $('#toggleCam4Btn');
    if (toggleCam4Btn) {
      toggleCam4Btn.textContent = isCam4Hidden ? 'Cam 4: OFF' : 'Cam 4: ON';
      toggleCam4Btn.classList.toggle('dimmed', isCam4Hidden);
      toggleCam4Btn.classList.toggle('on', !isCam4Hidden);
    }

    // Update tile visibility based on layout and hiddenCams
    let visibleIdx = 0;
    players.forEach((p, idx) => {
      if (!p || !p.tile) return;

      p.tile.classList.toggle('main', idx === mainIdx);
      p.tile.classList.toggle('selected', idx === mainIdx);
      p.tile.classList.remove('vis5-top');

      if (hidden.includes(idx)) {
        p.tile.classList.add('hidden-tile');
        if (p.video && userHidden.includes(idx)) p.video.muted = true;
        return;
      }

      if (state.layout === 'single') {
        p.tile.classList.toggle('hidden-tile', idx !== mainIdx);
      } else if (state.layout === 'duo') {
        const availableIndices = cams.map((_, i) => i).filter(i => !hidden.includes(i));
        let mPos = availableIndices.indexOf(mainIdx);
        if (mPos === -1) mPos = 0;
        let second = availableIndices[(mPos + 1) % availableIndices.length];
        p.tile.classList.toggle('hidden-tile', idx !== mainIdx && idx !== second);
      } else {
        p.tile.classList.remove('hidden-tile');
        if (visibleCount === 5 && visibleIdx < 2) {
          p.tile.classList.add('vis5-top');
        }
        visibleIdx++;
      }
    });

    // Update header zoom button to reflect main camera
    const mainP = players[state.main];
    if (mainP) {
      const headerZoomResetBtn = $('#zoomResetBtn');
      if (headerZoomResetBtn) {
        headerZoomResetBtn.textContent = `${mainP.z.s.toFixed(1)}×`;
        headerZoomResetBtn.classList.toggle('on', mainP.z.s > 1.01);
      }
    }

    store.setState(state);
  }

  // Set Main Camera
  function setMainCam(index) {
    if (isCamHidden(index)) {
      toggleCam(index); // Auto-unhide if user selects it as main
    }
    state.main = index;
    if (state.solo) {
      players.forEach((p, i) => {
        if (p && p.video) p.video.muted = (i !== index);
      });
      updateMuteUI();
    }
    applyLayout();
    toast(`Main: Cam ${cams[index]?.number || (index + 1)} (${cams[index]?.name || ''})`);
  }

  // Audio Solo & Mute Coordination
  function toggleMute(index) {
    const p = players[index];
    if (!p || !p.video) return;

    // Wake up Web Audio context on user gesture
    getAudioContext();

    const willUnmute = p.video.muted;

    if (state.solo && willUnmute) {
      players.forEach((otherP, i) => {
        if (otherP && otherP.video) {
          otherP.video.muted = (i !== index);
        }
      });
    } else {
      p.video.muted = !p.video.muted;
    }

    updateMuteUI();
  }

  function updateMuteUI() {
    players.forEach((p, i) => {
      if (!p || !p.video) return;
      const isMuted = p.video.muted;
      const muteFlag = $(`#muteflag-${i}`);
      const muteBtn = $(`#tile-${i} .mute-btn`);

      if (muteFlag) muteFlag.style.display = isMuted ? 'block' : 'none';
      if (muteBtn) {
        muteBtn.textContent = isMuted ? 'UNMUTE' : 'MUTE';
        muteBtn.classList.toggle('on', !isMuted);
      }
    });
  }

  // Wire tile hover controls
  function wireTileBarEvents() {
    $$('.mute-btn').forEach(btn => {
      btn.addEventListener('click', () => toggleMute(+btn.dataset.index));
    });

    $$('.solo-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = +btn.dataset.index;
        state.solo = true;
        $('#soloBtn').classList.add('on');
        setMainCam(idx);
      });
    });

    $$('.boost-btn').forEach(btn => {
      btn.addEventListener('click', () => cycleCamBoost(+btn.dataset.index));
    });

    $$('.zout-btn').forEach(btn => {
      btn.addEventListener('click', () => zoomBy(+btn.dataset.index, 0.8));
    });

    $$('.z0-btn').forEach(btn => {
      btn.addEventListener('click', () => zoomReset(+btn.dataset.index));
    });

    $$('.zin-btn').forEach(btn => {
      btn.addEventListener('click', () => zoomBy(+btn.dataset.index, 1.25));
    });

    $$('.reload-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = +btn.dataset.index;
        loadStream(idx);
        toast(`Reloading Cam ${cams[idx].number}...`);
      });
    });

    $$('.main-btn').forEach(btn => {
      btn.addEventListener('click', () => setMainCam(+btn.dataset.index));
    });

    $$('.hide-tile-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleCam(+btn.dataset.index);
      });
    });
  }

  // Wire header buttons
  function drawCameraLayout(ctx) {
    const bounds = grid.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return false;

    const sx = ctx.canvas.width / bounds.width;
    const sy = ctx.canvas.height / bounds.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    let drewFrame = false;
    for (const p of players) {
      const video = p?.video;
      if (!video?.videoWidth || video.readyState < 2) continue;
      const tile = p.tile.getBoundingClientRect();
      if (!tile.width || !tile.height) continue;
      const rect = video.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;

      const fit = video.classList.contains('fit-cover') ? Math.max : Math.min;
      const scale = fit(rect.width / video.videoWidth, rect.height / video.videoHeight);
      const width = video.videoWidth * scale;
      const height = video.videoHeight * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect((tile.left - bounds.left) * sx, (tile.top - bounds.top) * sy, tile.width * sx, tile.height * sy);
      ctx.clip();
      try {
        ctx.drawImage(video,
          (rect.left - bounds.left + (rect.width - width) / 2) * sx,
          (rect.top - bounds.top + (rect.height - height) / 2) * sy,
          width * sx, height * sy);
        drewFrame = true;
      } finally {
        ctx.restore();
      }
    }
    return drewFrame;
  }

  function takeScreenshot() {
    const bounds = grid.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    const scale = Math.min(window.devicePixelRatio || 1, 3840 / Math.max(bounds.width, bounds.height));
    canvas.width = Math.round(bounds.width * scale);
    canvas.height = Math.round(bounds.height * scale);
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx || !canvas.width || !canvas.height || !drawCameraLayout(ctx)) {
        toast('Wait for a visible camera to load before taking a screenshot');
        return;
      }
      canvas.toBlob(blob => {
        if (!blob) {
          toast('Could not save the screenshot');
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `kuyacam-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }, 'image/png');
    } catch (error) {
      console.error('Screenshot capture failed:', error);
      toast('Could not capture this camera layout');
    }
  }

  function wireHeaderEvents() {
    // Auto-reveal header on mouse near top edge
    let headerTimer;
    window.addEventListener('mousemove', e => {
      const header = $('header');
      if (!header || matchMedia('(hover: none)').matches) return; // touch taps fire fake mousemoves that fight the ☰ toggle
      if (e.clientY <= 55) {
        header.classList.add('show-header');
        clearTimeout(headerTimer);
      } else if (!header.matches(':hover') && !$('#settingsModal:not(.hidden)')) {
        clearTimeout(headerTimer);
        headerTimer = setTimeout(() => {
          header.classList.remove('show-header');
        }, 500);
      }
    });

    $('header').addEventListener('mouseleave', () => {
      const header = $('header');
      if (header && !$('#settingsModal:not(.hidden)')) {
        header.classList.remove('show-header');
      }
    });

    // Touch: ☰ toggles the header panel; tap a cam to show its title/bar for 3s (no hover on phones)
    const hdr = $('header');
    $('#menuBtn')?.addEventListener('click', () => hdr.classList.toggle('show-header'));
    $('#grid').addEventListener('pointerup', e => {
      if (e.pointerType !== 'touch' || e.target.closest('button')) return;
      const tile = e.target.closest('.tile');
      if (!tile || tile.dragged) return;
      if (hdr.classList.contains('show-header')) { hdr.classList.remove('show-header'); return; }
      // portrait stacked layout: tapping a strip cam promotes it to main
      if (matchMedia('(max-width: 700px) and (orientation: portrait)').matches && state.layout !== 'single' && !tile.classList.contains('main')) { setMainCam(+tile.dataset.index); return; }
      tile.classList.add('showbar');
      clearTimeout(tile.barTimer);
      tile.barTimer = setTimeout(() => tile.classList.remove('showbar'), 3000);
    });

    // Layout switchers
    $('#layoutGrp').addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      state.layout = btn.dataset.layout;
      applyLayout();
    });

    // Cam 1-5 switchers in header
    $('#camGrp')?.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      setMainCam(+btn.dataset.cam);
    });

    // Cam Show/Hide visibility switchers in header
    $('#camVisGrp')?.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn || btn.dataset.visCam === undefined) return;
      toggleCam(+btn.dataset.visCam);
    });

    // Toggle Cam 4 button in header (legacy)
    const toggleCam4Btn = $('#toggleCam4Btn');
    if (toggleCam4Btn) {
      toggleCam4Btn.addEventListener('click', toggleCam4);
    }

    // Audio Boost in header
    const globalBoostBtn = $('#globalBoostBtn');
    if (globalBoostBtn) {
      globalBoostBtn.addEventListener('click', cycleGlobalBoost);
    }

    // Fit contain / cover
    $('#fitBtn').addEventListener('click', () => {
      state.fit = state.fit === 'contain' ? 'cover' : 'contain';
      $('#fitBtn').textContent = state.fit;
      $$('video').forEach(v => v.classList.toggle('fit-cover', state.fit === 'cover'));
      store.setState(state);
      toast(`Video Fit: ${state.fit}`);
    });

    // Audio All Off
    $('#audioAllBtn').addEventListener('click', () => {
      players.forEach(p => { if (p && p.video) p.video.muted = true; });
      updateMuteUI();
      toast('All Audio Muted');
    });

    // Audio Solo toggle
    $('#soloBtn').addEventListener('click', () => {
      state.solo = !state.solo;
      $('#soloBtn').classList.toggle('on', state.solo);
      store.setState(state);
      if (state.solo) {
        players.forEach((p, i) => { if (p && p.video) p.video.muted = (i !== state.main); });
        updateMuteUI();
      }
      toast(state.solo ? 'Solo Audio: ON' : 'Solo Audio: OFF');
    });

    $('#reloadAllBtn')?.addEventListener('click', reloadAllFeeds);
    $('#screenshotBtn').addEventListener('click', takeScreenshot);

    videoQuality.addEventListener('change', () => {
      state.videoQuality = Number(videoQuality.value);
      store.setState(state);
      players.forEach((p, index) => {
        if (isCamHidden(index)) return;
        if (p.player?.getVariantTracks) {
          applyVideoQuality(p.player);
        } else if (window.PBBStream && p.player instanceof PBBStream) {
          loadStream(index);
        }
      });
    });

    // High-Fidelity Multi-Cam Layout Recorder:
    // Powered by Kuya Cam Server-Side Decryption Relay (unencrypted MP4 streams)
    // 1-Click Silent Recording: Captures custom layout directly via Canvas + Web Audio API
    // Zero browser permission dialogs, zero black DRM frames!
    // Saves clean .MP4 (or .MKV) with timestamped chunks every 10 minutes until stopped.
    let rec = null, stopRec = null;
    if (!HTMLCanvasElement.prototype.captureStream || !window.MediaRecorder) {
      $('#recBtn')?.remove();
    }
    $('#recBtn')?.addEventListener('click', () => {
      const btn = $('#recBtn');
      if (rec) { stopRec(); return; }

      const mainV = players[state.main]?.video;
      if (!mainV || mainV.readyState < 2) {
        toast('Wait for the main camera to load before recording');
        return;
      }

      // 1. Compose the exact active multi-cam layout onto a virtual high-res canvas
      const grid = $('#grid'), gr0 = grid.getBoundingClientRect(), scale = Math.min(1, 1920 / gr0.width);
      const cv = document.createElement('canvas');
      cv.width = Math.round(gr0.width * scale);
      cv.height = Math.round(gr0.height * scale);
      const ctx = cv.getContext('2d');

      const draw = () => drawCameraLayout(ctx);
      draw();
      const drawTimer = setInterval(draw, 1000 / 30);
      const stream = cv.captureStream(30);

      // 2. Attach clean audio track from Web Audio API master gain
      try {
        const p = players[state.main];
        const aCtx = getAudioContext();
        if (aCtx && p?.gainNode) {
          const audioDest = aCtx.createMediaStreamDestination();
          p.gainNode.connect(audioDest);
          audioDest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
        }
      } catch (e) {
        console.warn('[recorder] Web Audio notice:', e);
      }

      // 3. Prioritize standard MP4 (H.264) first for native Windows/Mac playback, then Matroska MKV
      const candidates = [
        { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
        { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
        { mime: 'video/mp4;codecs=h264,aac', ext: 'mp4' },
        { mime: 'video/mp4;codecs=h264', ext: 'mp4' },
        { mime: 'video/mp4', ext: 'mp4' },
        { mime: 'video/x-matroska;codecs=avc1,opus', ext: 'mkv' },
        { mime: 'video/x-matroska;codecs=h264', ext: 'mkv' },
        { mime: 'video/x-matroska', ext: 'mkv' },
        { mime: 'video/webm;codecs=h264', ext: 'mkv' },
        { mime: 'video/webm;codecs=vp9,opus', ext: 'mkv' },
        { mime: 'video/webm;codecs=vp8,opus', ext: 'mkv' },
        { mime: 'video/webm', ext: 'mkv' }
      ];

      let chosen = null;
      for (const c of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mime)) {
          try {
            const testRec = new MediaRecorder(stream, { mimeType: c.mime });
            chosen = c;
            break;
          } catch (e) {
            console.warn(`[recorder] Codec ${c.mime} reported supported but instantiation failed:`, e);
          }
        }
      }
      if (!chosen) {
        chosen = { mime: '', ext: 'mp4' };
      }

      const t0 = Date.now(), pad = n => String(n).padStart(2, '0');
      const now = new Date(t0);
      const timeStamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      let part = 0, stopping = false, segTimer;

      const startPart = () => {
        try {
          const chunks = [], n = ++part;
          const options = chosen.mime ? { mimeType: chosen.mime } : undefined;
          const r = rec = new MediaRecorder(stream, options);
          r.ondataavailable = e => e.data && e.data.size && chunks.push(e.data);
          r.onstop = () => {
            if (chunks.length === 0) {
              console.warn('[recorder] No chunks captured in recording part');
              return;
            }
            const blob = new Blob(chunks, { type: chosen.mime || (chosen.ext === 'mp4' ? 'video/mp4' : 'video/x-matroska') });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `kuyacam-${timeStamp}-part${pad(n)}.${chosen.ext}`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 10000);
            if (stopping) return;
            startPart();
          };
          r.start(1000);
          segTimer = setTimeout(() => r.state !== 'inactive' && r.stop(), 600000);
        } catch (err) {
          console.error('[recorder] MediaRecorder start error:', err);
          toast(`Recording error: ${err.message}`);
          finish();
        }
      };

      const finish = () => {
        stopping = true;
        clearTimeout(segTimer);
        clearInterval(drawTimer);
        clearInterval(clock);
        if (stream) {
          stream.getTracks().forEach(t => {
            try { t.stop(); } catch {}
          });
        }
        if (rec && rec.state !== 'inactive') {
          rec.onstop = (orig => function () {
            orig.call(this);
            rec = null;
            btn.classList.remove('recording');
            btn.textContent = '⏺ Rec';
            toast(`Recording saved as .${chosen.ext.toUpperCase()} (${part} file${part > 1 ? 's' : ''})`);
          })(rec.onstop);
          rec.stop();
        } else {
          rec = null;
          btn.classList.remove('recording');
          btn.textContent = '⏺ Rec';
        }
      };

      stopRec = finish;
      startPart();
      const tick = () => { const s = Math.floor((Date.now() - t0) / 1000); btn.textContent = `⏹ ${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
      tick(); const clock = setInterval(tick, 500);
      btn.classList.add('recording');
      toast(`Recording layout as .${chosen.ext.toUpperCase()} (new file every 10 min)...`);
    });

    // Fullscreen
    $('#fsBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });

    const pipBtn = $('#pipBtn');
    if (document.pictureInPictureEnabled && HTMLVideoElement.prototype.requestPictureInPicture) {
      const setPiPActive = active => {
        pipBtn.classList.toggle('on', active);
        pipBtn.setAttribute('aria-pressed', String(active));
      };

      pipBtn.hidden = false;
      pipBtn.addEventListener('click', async () => {
        if (pipBtn.disabled) return;
        const video = players[state.main]?.video;
        const isActive = document.pictureInPictureElement;
        if (!isActive && (!video?.videoWidth || video.readyState < HTMLMediaElement.HAVE_METADATA)) {
          toast('Wait for the main camera to load before opening Picture-in-Picture.');
          return;
        }

        pipBtn.disabled = true;
        getAudioContext(); // resume audio on this click; PiP window controls don't count as a page gesture
        try {
          if (isActive) {
            await document.exitPictureInPicture();
          } else {
            await video.requestPictureInPicture();
            video.addEventListener('leavepictureinpicture', () => setPiPActive(false), { once: true });
          }
        } catch {
          toast('Could not toggle Picture-in-Picture.');
        } finally {
          setPiPActive(Boolean(document.pictureInPictureElement));
          pipBtn.disabled = false;
        }
      });
    }

    // Settings Modal (removed in production by checkVercelProduction, hence ?.)
    $('#settingsBtn')?.addEventListener('click', openSettings);
    $('#closeSettingsBtn')?.addEventListener('click', closeSettings);
    $('#saveSettingsBtn')?.addEventListener('click', saveSettings);
    $('#resetSettingsBtn')?.addEventListener('click', resetSettings);

    wireTokenManager();
  }

  // ==========================================================================
  // Akamai Token Manager (Phase 2: in-app paste, Phase 3: expiry countdowns,
  // Phase 4: trigger upstream auto-refresh). Backed by /api/tokens on server.js.
  // ==========================================================================
  const tokenUi = { list: [], canEdit: false, available: false, parseTimer: null };

  function fmtRemaining(ms) {
    if (ms == null) return '—';
    if (ms <= 0) return 'EXPIRED';
    const m = Math.floor(ms / 60000);
    const h = Math.floor(m / 60);
    if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
    if (h >= 1) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
    return `${m}m`;
  }

  function tokenState(t) {
    if (!t || !t.expiresAt) return 'missing';
    const ms = Date.parse(t.expiresAt) - Date.now();
    return ms <= 0 ? 'expired' : ms < 2 * 3600000 ? 'expiring' : 'valid';
  }

  function fmtPht(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' PHT';
  }

  async function fetchTokens() {
    try {
      const res = await fetch('/api/tokens', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      tokenUi.list = data.tokens || [];
      tokenUi.canEdit = !!data.canEdit;
      tokenUi.available = true;
      const btn = $('#tokensBtn');
      if (btn) btn.hidden = false;
    } catch (e) {
      tokenUi.available = false; // Static hosting (Vercel) or older server: hide token UI
    }
    renderTokenBadges();
    if (!$('#tokensModal')?.classList.contains('hidden')) renderTokenList();
  }

  function renderTokenBadges() {
    let worst = 'valid';
    const rank = { valid: 0, expiring: 1, missing: 2, expired: 2 };
    cams.forEach((cam, i) => {
      const badge = $(`#token-badge-${i}`);
      if (!badge) return;
      const t = tokenUi.list.find(x => x.alias === cam.alias);
      if (!tokenUi.available || !t) { badge.style.display = 'none'; return; }
      if (t.noToken) {
        badge.className = 'badge token tok-valid';
        badge.textContent = '🔑 OPEN';
        badge.title = 'Open Akamai stream (no expiring token needed)';
        badge.style.display = '';
        return;
      }
      const st = tokenState(t);
      const ms = t.expiresAt ? Date.parse(t.expiresAt) - Date.now() : null;
      badge.className = `badge token tok-${st}`;
      badge.textContent = st === 'expired' || st === 'missing' ? '🔑 EXPIRED' : `🔑 ${fmtRemaining(ms)}`;
      badge.title = `Token expires ${fmtPht(t.expiresAt)} · source: ${t.source || '—'}`;
      badge.style.display = '';
      if (!isCamHidden(i) && rank[st] > rank[worst]) worst = st;
    });
    const dot = $('#tokensDot');
    if (dot) dot.className = `tok-dot tok-${worst === 'missing' ? 'expired' : worst}`;
  }

  function renderTokenList() {
    const list = $('#tokenList');
    if (!list) return;
    list.innerHTML = '';
    cams.forEach((cam) => {
      const t = tokenUi.list.find(x => x.alias === cam.alias);
      const isOpen = !!(t && t.noToken);
      const st = isOpen ? 'valid' : tokenState(t);
      const ms = t && t.expiresAt ? Date.parse(t.expiresAt) - Date.now() : null;
      const auto = t && t.auto && t.auto.lastResult ? ` · auto: ${escapeHtml(t.auto.lastResult)}` : '';
      const item = document.createElement('div');
      item.className = `token-item tok-${st}`;
      item.innerHTML = `
        <span class="cam">CAM ${escapeHtml(cam.number)}</span>
        <span class="name">${escapeHtml(cam.name)} <span style="color:var(--dim)">(${escapeHtml(cam.alias)})</span></span>
        <span class="left">${isOpen ? 'OPEN' : (st === 'missing' ? 'NO TOKEN' : fmtRemaining(ms))}</span>
        <span class="meta">${isOpen ? 'No expiring token required · ClearKey decrypted locally' : `Expires ${fmtPht(t && t.expiresAt)} · updated ${fmtPht(t && t.updatedAt)} · source: ${escapeHtml((t && t.source) || '—')}${auto}`}</span>
      `;
      list.appendChild(item);
    });
  }

  function populateTokenAliasSelect() {
    const sel = $('#tokenAlias');
    if (!sel) return;
    sel.innerHTML = '<option value="*">All Cameras (Recommended · shared token)</option>' +
      '<option value="">Single camera (auto-detect from URL)</option>' +
      cams.map(c =>
        `<option value="${escapeHtml(c.alias)}">CAM ${escapeHtml(c.number)} · ${escapeHtml(c.name)} only</option>`).join('');
  }

  function setTokenMsg(text, kind = '') {
    const el = $('#tokenMsg');
    if (!el) return;
    el.textContent = text;
    el.className = 'token-msg' + (kind ? ' ' + kind : '');
  }

  async function previewTokenInput() {
    const det = $('#tokenDetect');
    const input = $('#tokenInput').value.trim();
    if (!input) { det.textContent = 'Waiting for input…'; det.className = 'token-detect'; return; }
    try {
      const selVal = $('#tokenAlias').value;
      const isAll = selVal === '*';
      const res = await fetch('/api/tokens/parse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, alias: selVal || null })
      });
      const d = await res.json();
      if (!d.success) throw new Error(d.error);
      const cam = cams.find(c => c.alias === d.alias);
      const ms = d.expiresAt ? Date.parse(d.expiresAt) - Date.now() : null;
      const validTime = ms == null || ms > 0;
      if (isAll) {
        det.className = 'token-detect ' + (validTime ? 'ok' : 'err');
        const keyNote = d.hasKey
          ? (cam && d.detected ? ` · ClearKey scoped to CAM ${cam.number}` : ' · ClearKey ignored (no single cam URL)')
          : '';
        const uaNote = d.hasUserAgent ? ' · User-Agent from command' : '';
        det.textContent = `✓ Will update ALL ${cams.length} cameras · expires ${fmtPht(d.expiresAt)} (${fmtRemaining(ms)})${uaNote}${keyNote}`;
      } else {
        det.className = 'token-detect ' + (cam && validTime ? 'ok' : 'err');
        det.textContent = `${cam ? `✓ CAM ${cam.number} · ${cam.name}${d.detected ? ' (auto-detected)' : ''}` : '⚠ Camera not detected — choose one above'}`
          + ` · expires ${fmtPht(d.expiresAt)} (${fmtRemaining(ms)})`
          + (d.hasUserAgent ? ' · User-Agent from command' : '')
          + (d.hasKey ? ' · ClearKey included' : '');
      }
    } catch (e) {
      det.className = 'token-detect err';
      det.textContent = '⚠ ' + e.message;
    }
  }

  function reloadCamsByAlias(alias) {
    cams.forEach((c, i) => { if (c.alias === alias && !isCamHidden(i)) loadStream(i); });
  }

  async function applyToken() {
    const btn = $('#tokenApplyBtn');
    const input = $('#tokenInput').value.trim();
    if (!input) { setTokenMsg('Paste a command, URL, or token first.', 'err'); return; }
    btn.disabled = true;
    setTokenMsg('Validating with Akamai…');
    try {
      const selVal = $('#tokenAlias').value;
      const applyAll = selVal === '*';
      const res = await fetch('/api/tokens', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input,
          alias: applyAll ? '*' : (selVal || null),
          applyAll,
          force: $('#tokenForce').checked
        })
      });
      const d = await res.json();
      if (!d.success) throw new Error(d.error);
      const cam = cams.find(c => c.alias === d.alias);
      const updatedList = Array.isArray(d.updatedAliases) && d.updatedAliases.length ? d.updatedAliases : [d.alias];
      const keyCam = d.keyAlias ? cams.find(c => c.alias === d.keyAlias) : null;
      const keyNote = d.keyChanged ? ` · ClearKey updated (${keyCam ? `CAM ${keyCam.number}` : d.keyAlias})` : '';
      if (d.applyAll) {
        setTokenMsg(`✓ Updated ALL ${updatedList.length} cameras · valid until ${fmtPht(d.token.expiresAt)}${keyNote}. Reloading feeds…`, 'ok');
        toast(`🔑 All ${updatedList.length} camera tokens updated`);
      } else {
        setTokenMsg(`✓ Updated CAM ${cam ? cam.number : d.alias} · valid until ${fmtPht(d.token.expiresAt)}${keyNote}. Reloading feed…`, 'ok');
        toast(`🔑 CAM ${cam ? cam.number : d.alias} token updated`);
      }
      $('#tokenInput').value = '';
      $('#tokenDetect').textContent = 'Waiting for input…';
      $('#tokenDetect').className = 'token-detect';
      updatedList.forEach(a => reloadCamsByAlias(a));
      await fetchTokens();
    } catch (e) {
      setTokenMsg('✕ ' + e.message, 'err');
    } finally {
      btn.disabled = !tokenUi.canEdit;
    }
  }

  async function triggerAutoRefresh() {
    const btn = $('#tokenAutoBtn');
    btn.disabled = true;
    setTokenMsg('Asking upstream for fresh tokens…');
    try {
      const res = await fetch('/api/tokens/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await res.json();
      if (!d.success) throw new Error(d.error);
      const ok = d.results.filter(r => r.ok);
      ok.forEach(r => reloadCamsByAlias(r.alias));
      const lines = d.results.map(r => `${r.alias}: ${r.ok ? '✓ refreshed' : (r.message || r.reason || 'no change')}`);
      setTokenMsg(lines.join('\n'), ok.length ? 'ok' : 'err');
      await fetchTokens();
    } catch (e) {
      setTokenMsg('✕ ' + e.message, 'err');
    } finally {
      btn.disabled = !tokenUi.canEdit;
    }
  }

  function openTokens() {
    populateTokenAliasSelect();
    renderTokenList();
    setTokenMsg(tokenUi.canEdit ? '' : 'Read-only: token updates are only allowed on the computer running server.js (localhost).', tokenUi.canEdit ? '' : 'err');
    $('#tokenApplyBtn').disabled = !tokenUi.canEdit;
    $('#tokenAutoBtn').disabled = !tokenUi.canEdit;
    $('#tokenInput').disabled = !tokenUi.canEdit;
    $('#tokensModal').classList.remove('hidden');
    fetchTokens();
    if (tokenUi.canEdit) setTimeout(() => $('#tokenInput').focus(), 50);
  }

  function closeTokens() {
    $('#tokensModal')?.classList.add('hidden');
  }

  function wireTokenManager() {
    $('#tokensBtn')?.addEventListener('click', openTokens);
    $('#closeTokensBtn')?.addEventListener('click', closeTokens);
    $('#tokenApplyBtn')?.addEventListener('click', applyToken);
    $('#tokenAutoBtn')?.addEventListener('click', triggerAutoRefresh);
    $('#tokensModal')?.addEventListener('click', e => { if (e.target.id === 'tokensModal') closeTokens(); });
    const onInput = () => { clearTimeout(tokenUi.parseTimer); tokenUi.parseTimer = setTimeout(previewTokenInput, 250); };
    $('#tokenInput')?.addEventListener('input', onInput);
    $('#tokenAlias')?.addEventListener('change', onInput);
    $('#tokenInput')?.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) applyToken(); });

    fetchTokens();
    setInterval(fetchTokens, 60000);       // refresh server state (auto-refresh results)
    setInterval(renderTokenBadges, 30000); // smooth local countdown
  }

  function gatherCurrentSettings() {
    const inputs = $$('#settingsCamList input[data-cam-idx]');
    const updated = JSON.parse(JSON.stringify(cams));
    inputs.forEach(input => {
      const idx = +input.dataset.camIdx;
      const field = input.dataset.field;
      if (updated[idx]) {
        updated[idx][field] = input.value.trim();
      }
    });
    return updated;
  }

  // Settings Modal Controller
  function openSettings() {
    const list = $('#settingsCamList');
    list.innerHTML = '';

    cams.forEach((cam, i) => {
      const card = document.createElement('div');
      card.className = 'cam-config-card';
      card.innerHTML = `
        <h4>
          <span>CAM ${cam.number}: ${cam.name}</span>
          <span style="color:var(--dim);font-size:10px;">ID: ${cam.id}</span>
        </h4>
        <div class="form-grid">
          <div class="form-row">
            <label>Camera Name</label>
            <input type="text" value="${escapeHtml(cam.name)}" data-cam-idx="${i}" data-field="name" />
          </div>
          <div class="form-row">
            <label>Location / Description</label>
            <input type="text" value="${escapeHtml(cam.description || '')}" data-cam-idx="${i}" data-field="description" />
          </div>
        </div>
        <div class="form-row">
          <label>MPEG-DASH / HLS Manifest URL (.mpd / .m3u8)</label>
          <input type="text" value="${escapeHtml(cam.url)}" data-cam-idx="${i}" data-field="url" />
        </div>
        <div class="form-grid">
          <div class="form-row">
            <label style="color:var(--accent);">ClearKey KID (Hex ID)</label>
            <input type="text" placeholder="e.g. 4d670633e75d461186e8244c1d341736" value="${escapeHtml(cam.kid || '')}" data-cam-idx="${i}" data-field="kid" />
          </div>
          <div class="form-row">
            <label style="color:var(--ok);">ClearKey KEY (Hex Key)</label>
            <input type="text" placeholder="e.g. a3c1b9934293e1f52c2843813c352229" value="${escapeHtml(cam.key || '')}" data-cam-idx="${i}" data-field="key" />
          </div>
        </div>
      `;
      list.appendChild(card);
    });

    $('#settingsModal').classList.remove('hidden');
  }

  function closeSettings() {
    $('#settingsModal')?.classList.add('hidden');
  }

  function saveSettings() {
    const inputs = $$('#settingsCamList input[data-cam-idx]');
    inputs.forEach(input => {
      const idx = +input.dataset.camIdx;
      const field = input.dataset.field;
      if (cams[idx]) {
        cams[idx][field] = input.value.trim();
      }
    });

    store.setCams(cams);
    closeSettings();
    toast('Stream settings saved. Reloading...');
    renderHeaderCamButtons();
    buildTiles();
    applyLayout();
  }

  function resetSettings() {
    if (confirm(`Reset all ${cams.length} camera streams and ClearKey pairs to defaults?`)) {
      localStorage.removeItem('kuyacam_cams');
      cams = JSON.parse(JSON.stringify(window.DEFAULT_CAMS));
      openSettings();
      toast('Reset to default stream configs');
      renderHeaderCamButtons();
      buildTiles();
      applyLayout();
    }
  }

  // Keyboard Shortcuts
  function wireKeyboard() {
    window.addEventListener('keydown', e => {
      if (e.target.matches('input, textarea, select')) return;
      if (e.key === 'Escape') { closeSettings(); closeTokens(); return; }
      if (/^[1-6]$/.test(e.key)) { setMainCam(+e.key - 1); return; }

      const k = e.key.toLowerCase();
      if (k === 'f') {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
      } else if (k === 'm') {
        toggleMute(state.main);
      } else if (k === 'g') {
        state.layout = 'grid'; applyLayout();
      } else if (k === 't') {
        state.layout = 'top'; applyLayout();
      } else if (k === 's') {
        state.layout = 'side'; applyLayout();
      } else if (k === 'r') {
        reloadAllFeeds();
      } else if (k === 'h') {
        toggleCam(state.main);
      } else if (k === 'b') {
        cycleCamBoost(state.main);
      } else if (e.key === '+' || e.key === '=') {
        zoomBy(state.main, 1.25);
      } else if (e.key === '-') {
        zoomBy(state.main, 0.8);
      } else if (e.key === '0') {
        zoomReset(state.main);
      }
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Run on load
  document.addEventListener('DOMContentLoaded', init);
})();
