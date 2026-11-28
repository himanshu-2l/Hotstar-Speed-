(function () {
  'use strict';

  if (globalThis.__hsContentLoaded) {
    return;
  }
  globalThis.__hsContentLoaded = true;

  const core = globalThis.HotstarSpeedCore;
  if (!core) {
    console.warn('[HotstarSpeed] Missing HotstarSpeedCore');
    return;
  }

  const {
    SPEED_PRESETS,
    DEFAULT_SPEED,
    STORAGE_KEY,
    LAST_SPEED_KEY,
    ENABLED_KEY,
    SHOW_SPEEDS_KEY,
    AD_BLOCK_KEY,
    ADS_BLOCKED_KEY,
    EPSILON,
    sanitizeSpeed,
    formatSpeed,
    stepSpeed,
    toggleResetSpeed,
    resolveEffectiveSpeed,
    extractShowKey,
    computeSeekTime,
    detectAdState,
    isEditableTarget,
    applySpeedToVideo,
    findAllVideos,
    isMainPlayerVideo
  } = core;

  const state = {
    speed: DEFAULT_SPEED,
    desiredSpeed: DEFAULT_SPEED,
    globalSpeed: DEFAULT_SPEED,
    enabled: true,
    adBlockEnabled: true,
    adsBlockedCount: 0,
    inAd: false,
    preAdMuted: false,
    lastNonDefaultSpeed: 1.5,
    showKey: extractShowKey(location.href),
    showSpeeds: {},
    lastHref: location.href,
    menuOpen: false,
    hovered: false,
    activeVideo: null
  };

  const trackedVideos = new WeakSet();
  let hideTimer = null;
  let toastTimer = null;
  let adsPersistTimer = null;
  let syncRaf = null;
  let resizeObserver = null;

  // --- Safe Chrome Storage Helpers ---

  function storageGet(keys, callback) {
    try {
      if (!chrome?.storage?.local) {
        callback({});
        return;
      }
      chrome.storage.local.get(keys, (result) => {
        if (chrome.runtime?.lastError) {
          console.warn('[HotstarSpeed] storage.get error:', chrome.runtime.lastError.message);
          callback({});
          return;
        }
        callback(result || {});
      });
    } catch (err) {
      console.warn('[HotstarSpeed] storage.get failed:', err);
      callback({});
    }
  }

  function storageSet(payload) {
    try {
      if (!chrome?.storage?.local) {
        return;
      }
      chrome.storage.local.set(payload, () => {
        if (chrome.runtime?.lastError) {
          console.warn('[HotstarSpeed] storage.set error:', chrome.runtime.lastError.message);
        }
      });
    } catch (err) {
      console.warn('[HotstarSpeed] storage.set failed:', err);
    }
  }

  // --- Shadow DOM Overlay ---

  const host = document.createElement('div');
  host.id = 'hs-speed-overlay-host';
  host.style.cssText = [
    'position: fixed',
    'z-index: 2147483647',
    'pointer-events: none',
    'display: none',
    'top: 0',
    'left: 0'
  ].join(';');

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }
    .hs-wrap {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      opacity: 0;
      transition: opacity 180ms ease, transform 180ms ease;
      pointer-events: none;
      user-select: none;
    }
    .hs-wrap.visible {
      opacity: 1;
      pointer-events: auto;
    }
    .hs-bar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      border-radius: 8px;
      background: rgba(11, 11, 13, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
    }
    .hs-trigger {
      appearance: none;
      border: none;
      background: transparent;
      color: #f3f3ef;
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.01em;
      padding: 5px 9px;
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 120ms ease, color 120ms ease;
    }
    .hs-trigger:hover {
      background: rgba(255, 255, 255, 0.10);
    }
    .hs-trigger.boosted {
      color: #e5a00d;
    }
    .hs-presets {
      display: none;
      align-items: center;
      gap: 3px;
      padding-right: 4px;
      border-right: 1px solid rgba(255, 255, 255, 0.10);
    }
    .hs-bar.open .hs-presets {
      display: inline-flex;
    }
    .hs-btn {
      appearance: none;
      border: none;
      background: transparent;
      color: #a1a1aa;
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      padding: 5px 8px;
      border-radius: 5px;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease, transform 80ms ease;
    }
    .hs-btn:hover {
      background: rgba(255, 255, 255, 0.11);
      color: #f3f3ef;
    }
    .hs-btn:active {
      transform: scale(0.97);
    }
    .hs-btn.active {
      background: #f3f3ef;
      color: #0b0b0d;
      font-weight: 600;
    }
    .hs-toast {
      opacity: 0;
      transform: translateY(-4px);
      transition: opacity 140ms ease, transform 140ms ease;
      background: rgba(11, 11, 13, 0.94);
      color: #f3f3ef;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
    }
    .hs-toast.show {
      opacity: 1;
      transform: translateY(0);
    }
  `;

  const wrap = document.createElement('div');
  wrap.className = 'hs-wrap';

  const bar = document.createElement('div');
  bar.className = 'hs-bar';

  const presetsRow = document.createElement('div');
  presetsRow.className = 'hs-presets';
  presetsRow.setAttribute('role', 'group');
  presetsRow.setAttribute('aria-label', 'Playback speed presets');

  const presetButtons = new Map();
  for (const preset of SPEED_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hs-btn';
    btn.textContent = formatSpeed(preset);
    btn.dataset.speed = String(preset);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSpeed(preset, { persist: true, showToast: false });
      state.menuOpen = false;
      renderOverlay();
      scheduleAutoHide();
    });
    presetsRow.appendChild(btn);
    presetButtons.set(preset, btn);
  }

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'hs-trigger';
  triggerBtn.title = 'Playback speed ([ slower, ] faster, \\ toggle 1x)';
  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.menuOpen = !state.menuOpen;
    renderOverlay();
    if (state.menuOpen) {
      clearAutoHide();
    } else {
      scheduleAutoHide();
    }
  });

  const toastEl = document.createElement('div');
  toastEl.className = 'hs-toast';
  toastEl.setAttribute('aria-live', 'polite');

  bar.appendChild(presetsRow);
  bar.appendChild(triggerBtn);
  wrap.appendChild(bar);
  wrap.appendChild(toastEl);
  shadow.appendChild(styleEl);
  shadow.appendChild(wrap);

  // Stop pointer/click events from bubbling into Hotstar's play/pause & fullscreen handlers
  for (const evtName of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) {
    host.addEventListener(evtName, (e) => {
      e.stopPropagation();
    });
  }

  host.addEventListener('mouseenter', () => {
    state.hovered = true;
    clearAutoHide();
    showOverlay();
  });

  host.addEventListener('mouseleave', () => {
    state.hovered = false;
    scheduleAutoHide();
  });

  function renderOverlay() {
    const label = formatSpeed(state.speed);
    triggerBtn.textContent = `${label} ▾`;
    triggerBtn.classList.toggle('boosted', Math.abs(state.speed - DEFAULT_SPEED) > EPSILON);
    bar.classList.toggle('open', state.menuOpen);

    for (const [preset, btn] of presetButtons.entries()) {
      btn.classList.toggle('active', Math.abs(state.speed - preset) <= EPSILON);
    }
  }

  function showOverlay() {
    if (!state.activeVideo) {
      return;
    }
    wrap.classList.add('visible');
  }

  function clearAutoHide() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function scheduleAutoHide() {
    clearAutoHide();
    if (state.hovered || state.menuOpen) {
      return;
    }
    hideTimer = setTimeout(() => {
      if (!state.hovered && !state.menuOpen) {
        wrap.classList.remove('visible');
      }
    }, 2600);
  }

  function flashToast(speedOrText) {
    toastEl.textContent =
      typeof speedOrText === 'number' ? `Speed: ${formatSpeed(speedOrText)}` : String(speedOrText);
    toastEl.classList.add('show');
    showOverlay();
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 1300);
    scheduleAutoHide();
  }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function ensureHostMounted() {
    const fsEl = getFullscreenElement();
    const targetParent =
      fsEl && fsEl.tagName !== 'VIDEO' ? fsEl : document.body || document.documentElement;

    if (targetParent && host.parentElement !== targetParent) {
      targetParent.appendChild(host);
    }
  }

  function positionOverlay() {
    const video = state.activeVideo;
    if (!video || !video.isConnected) {
      host.style.display = 'none';
      return;
    }

    const rect = video.getBoundingClientRect();
    if (rect.width < 160 || rect.height < 100) {
      host.style.display = 'none';
      return;
    }

    ensureHostMounted();
    host.style.display = 'block';

    const topPx = Math.max(12, Math.round(rect.top + 16));
    const rightPx = Math.max(14, Math.round(window.innerWidth - rect.right + 16));

    host.style.top = `${topPx}px`;
    host.style.right = `${rightPx}px`;
    host.style.left = 'auto';
  }

  // --- Video Binding, Speed Enforcement & Ad-Guard ---

  const cosmeticStyle = document.createElement('style');
  cosmeticStyle.id = 'hs-adblock-cosmetic';
  cosmeticStyle.textContent = `
    [data-testid="ad-banner"],
    [data-testid*="companion-ad"] {
      display: none !important;
    }
  `;

  function syncAdBlockState(enabled) {
    state.adBlockEnabled = enabled !== false;
    try {
      if (document.documentElement) {
        document.documentElement.dataset.hsAdBlock = state.adBlockEnabled ? '1' : '0';
      }
      const head = document.head || document.documentElement;
      if (state.adBlockEnabled && head && !cosmeticStyle.isConnected) {
        head.appendChild(cosmeticStyle);
      } else if (!state.adBlockEnabled && cosmeticStyle.isConnected) {
        cosmeticStyle.remove();
      }
    } catch (_err) {
      // Ignore
    }
  }

  function recordAdsBlocked(delta) {
    const inc = Math.max(0, Math.floor(Number(delta) || 0));
    if (inc <= 0) {
      return;
    }
    state.adsBlockedCount += inc;
    if (adsPersistTimer) {
      clearTimeout(adsPersistTimer);
    }
    adsPersistTimer = setTimeout(() => {
      adsPersistTimer = null;
      storageSet({ [ADS_BLOCKED_KEY]: state.adsBlockedCount });
    }, 400);
  }

  function runAdGuard(videos) {
    const { inAd, skipButton, adVideo } = detectAdState(document, state.activeVideo);
    const targetVideo = adVideo || state.activeVideo || videos[0] || null;

    if (!state.adBlockEnabled || !inAd) {
      if (state.inAd) {
        state.inAd = false;
        for (const v of videos) {
          if (v.dataset?.hsIsAd === '1') {
            delete v.dataset.hsIsAd;
          }
        }
        if (targetVideo) {
          targetVideo.muted = state.preAdMuted;
          applySpeedToVideo(targetVideo, state.speed);
        }
        syncMainWorldHook(state.speed);
      }
      return;
    }

    if (skipButton && typeof skipButton.click === 'function') {
      skipButton.click();
      recordAdsBlocked(1);
      flashToast('Ad skipped');
    }

    if (!state.inAd) {
      state.inAd = true;
      state.preAdMuted = Boolean(targetVideo?.muted);
      recordAdsBlocked(1);
      flashToast('Ad muted');
    }

    if (targetVideo && !targetVideo.muted) {
      targetVideo.muted = true;
    }

    if (adVideo) {
      if (adVideo.dataset) {
        adVideo.dataset.hsIsAd = '1';
      }
      adVideo.muted = true;
      if (Math.abs(adVideo.playbackRate - 16) > 0.5) {
        try {
          adVideo.playbackRate = 16;
        } catch (_err) {
          // Ignore browser max rate limit
        }
      }
    }
  }

  function syncMainWorldHook(speed) {
    try {
      if (document.documentElement) {
        document.documentElement.dataset.hsTargetSpeed = String(speed);
      }
      window.dispatchEvent(new CustomEvent('hs-speed-sync'));
    } catch (_err) {
      // Ignore cross-context dispatch issues
    }
  }

  function bindVideo(video) {
    if (!video || trackedVideos.has(video)) {
      return;
    }
    trackedVideos.add(video);

    const enforce = () => {
      if (video.dataset?.hsIsAd === '1') {
        return;
      }
      if (applySpeedToVideo(video, state.speed)) {
        syncMainWorldHook(state.speed);
      }
    };

    for (const evt of ['play', 'playing', 'loadedmetadata', 'durationchange', 'canplay', 'seeked', 'emptied']) {
      video.addEventListener(evt, enforce);
    }

    video.addEventListener('timeupdate', () => {
      if (video.dataset?.hsIsAd !== '1' && Math.abs(video.playbackRate - state.speed) > EPSILON) {
        enforce();
      }
    });

    video.addEventListener('ratechange', () => {
      if (video.dataset?.hsIsAd !== '1' && Math.abs(video.playbackRate - state.speed) > EPSILON) {
        enforce();
      }
    });

    enforce();
  }

  function pickActiveVideo(videos) {
    const fsEl = getFullscreenElement();
    let best = null;

    for (const video of videos) {
      if (!isMainPlayerVideo(video, fsEl)) {
        continue;
      }
      if (!video.paused && !video.ended) {
        return video;
      }
      if (!best) {
        best = video;
      }
    }
    return best;
  }

  function checkShowRouteChange() {
    if (location.href === state.lastHref) {
      return;
    }
    state.lastHref = location.href;
    const nextKey = extractShowKey(location.href);
    if (nextKey !== state.showKey) {
      state.showKey = nextKey;
      const showTarget =
        nextKey !== 'global' && state.showSpeeds[nextKey] !== undefined
          ? state.showSpeeds[nextKey]
          : state.globalSpeed;
      setSpeed(showTarget, { persist: false, showToast: false, enabled: state.enabled });
    }
  }

  function syncVideos() {
    syncRaf = null;
    checkShowRouteChange();
    const videos = findAllVideos(document);
    runAdGuard(videos);
    for (const video of videos) {
      bindVideo(video);
      if (video.dataset?.hsIsAd !== '1') {
        applySpeedToVideo(video, state.speed);
      }
    }
    syncMainWorldHook(state.speed);

    const nextActive = pickActiveVideo(videos);
    if (nextActive !== state.activeVideo) {
      if (resizeObserver && state.activeVideo) {
        resizeObserver.unobserve(state.activeVideo);
      }
      state.activeVideo = nextActive;
      if (state.activeVideo) {
        if (resizeObserver) {
          resizeObserver.observe(state.activeVideo);
        }
        showOverlay();
        scheduleAutoHide();
      } else {
        state.menuOpen = false;
      }
    }

    positionOverlay();
  }

  function scheduleSync() {
    if (syncRaf !== null) {
      return;
    }
    syncRaf = requestAnimationFrame(syncVideos);
  }

  function setSpeed(nextSpeed, options = {}) {
    const { persist = true, showToast = false, enabled = state.enabled } = options;
    const desired = sanitizeSpeed(nextSpeed);
    state.enabled = enabled !== false;
    state.desiredSpeed = desired;

    if (Math.abs(desired - DEFAULT_SPEED) > EPSILON) {
      state.lastNonDefaultSpeed = desired;
    }

    const effective = resolveEffectiveSpeed(state.enabled, desired);
    state.speed = effective;

    const videos = findAllVideos(document);
    for (const video of videos) {
      applySpeedToVideo(video, effective);
    }
    syncMainWorldHook(effective);

    renderOverlay();

    if (persist) {
      if (state.showKey !== 'global') {
        state.showSpeeds = { ...state.showSpeeds, [state.showKey]: desired };
        const keys = Object.keys(state.showSpeeds);
        if (keys.length > 50) {
          delete state.showSpeeds[keys[0]];
        }
      } else {
        state.globalSpeed = desired;
      }

      storageSet({
        [STORAGE_KEY]: desired,
        [LAST_SPEED_KEY]: state.lastNonDefaultSpeed,
        [ENABLED_KEY]: state.enabled,
        [SHOW_SPEEDS_KEY]: state.showSpeeds
      });
    }

    if (showToast && state.activeVideo) {
      flashToast(effective);
    }
  }

  async function togglePictureInPicture() {
    const video = state.activeVideo;
    if (!video) {
      return { ok: false, reason: 'no-video' };
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        flashToast('PiP Off');
        return { ok: true, inPiP: false };
      }
      if ('disablePictureInPicture' in video) {
        video.disablePictureInPicture = false;
      }
      if (typeof video.removeAttribute === 'function') {
        video.removeAttribute('disablepictureinpicture');
      }
      if (typeof video.requestPictureInPicture !== 'function') {
        flashToast('PiP unsupported');
        return { ok: false, reason: 'unsupported' };
      }
      await video.requestPictureInPicture();
      flashToast('PiP On');
      return { ok: true, inPiP: true };
    } catch (_err) {
      flashToast('PiP blocked by stream');
      return { ok: false, reason: 'blocked' };
    }
  }

  function seekBy(deltaSeconds) {
    const video = state.activeVideo;
    if (!video) {
      return;
    }
    const target = computeSeekTime(video.currentTime, video.duration, deltaSeconds);
    if (target === null) {
      return;
    }
    video.currentTime = target;
    flashToast(deltaSeconds > 0 ? `+${deltaSeconds}s` : `${deltaSeconds}s`);
  }

  // --- Global Listeners ---

  function handleUserActivity() {
    if (!state.activeVideo) {
      return;
    }
    showOverlay();
    scheduleAutoHide();
  }

  document.addEventListener('mousemove', handleUserActivity, { passive: true, capture: true });
  document.addEventListener('pointerdown', (e) => {
    if (state.menuOpen && (!e.composedPath || !e.composedPath().includes(host))) {
      state.menuOpen = false;
      renderOverlay();
    }
    handleUserActivity();
  }, { passive: true, capture: true });

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) {
      return;
    }
    if (!state.activeVideo) {
      return;
    }

    if (e.key === ']') {
      e.preventDefault();
      e.stopPropagation();
      setSpeed(stepSpeed(state.speed, +1), { persist: true, showToast: true, enabled: true });
    } else if (e.key === '[') {
      e.preventDefault();
      e.stopPropagation();
      setSpeed(stepSpeed(state.speed, -1), { persist: true, showToast: true, enabled: true });
    } else if (e.key === '\\') {
      e.preventDefault();
      e.stopPropagation();
      const { next, lastNonDefault } = toggleResetSpeed(state.speed, state.lastNonDefaultSpeed);
      state.lastNonDefaultSpeed = lastNonDefault;
      setSpeed(next, { persist: true, showToast: true, enabled: true });
    } else if ((e.key === 'p' || e.key === 'P') && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      togglePictureInPicture();
    } else if (e.shiftKey && e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      seekBy(30);
    } else if (e.shiftKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      seekBy(-5);
    }
  }, true);

  window.addEventListener('popstate', scheduleSync);

  for (const fsEvent of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(fsEvent, () => {
      scheduleSync();
      handleUserActivity();
    });
  }

  window.addEventListener('resize', positionOverlay, { passive: true });
  window.addEventListener('scroll', positionOverlay, { passive: true, capture: true });

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(positionOverlay);
  }

  const domObserver = new MutationObserver(() => {
    scheduleSync();
  });

  if (document.documentElement) {
    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  // Lightweight backup enforcement in case the player resets playbackRate silently
  setInterval(() => {
    if (document.visibilityState !== 'visible') {
      return;
    }
    const videos = findAllVideos(document);
    runAdGuard(videos);
    for (const video of videos) {
      bindVideo(video);
      if (video.dataset?.hsIsAd !== '1' && applySpeedToVideo(video, state.speed)) {
        syncMainWorldHook(state.speed);
      }
    }
  }, 500);

  window.addEventListener('hs-ad-blocked', (e) => {
    if (state.adBlockEnabled) {
      recordAdsBlocked(Number(e?.detail) || 1);
    }
  });

  // Direct message listener from toolbar popup for instant feedback
  try {
    if (chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg) {
          return;
        }
        if (msg.type === 'HS_SET_SPEED') {
          setSpeed(msg.speed, {
            persist: false,
            showToast: true,
            enabled: msg.enabled !== undefined ? msg.enabled : state.enabled
          });
          sendResponse?.({ ok: true, speed: state.speed });
        } else if (msg.type === 'HS_SET_ADBLOCK') {
          syncAdBlockState(msg.enabled);
          runAdGuard(findAllVideos(document));
          sendResponse?.({ ok: true, adBlockEnabled: state.adBlockEnabled });
        } else if (msg.type === 'HS_TOGGLE_PIP') {
          togglePictureInPicture().then((result) => sendResponse?.(result));
          return true;
        } else if (msg.type === 'HS_GET_STATUS') {
          const v = state.activeVideo;
          sendResponse?.({
            ok: Boolean(v),
            currentTime: v ? v.currentTime : 0,
            duration: v ? v.duration : 0,
            speed: state.speed,
            showKey: state.showKey,
            inPiP: Boolean(document.pictureInPictureElement)
          });
        }
      });
    }
  } catch (err) {
    console.warn('[HotstarSpeed] runtime.onMessage listener failed:', err);
  }

  // Sync changes triggered from the toolbar popup or another Hotstar tab
  try {
    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') {
          return;
        }
        if (changes[LAST_SPEED_KEY]) {
          state.lastNonDefaultSpeed = sanitizeSpeed(changes[LAST_SPEED_KEY].newValue);
        }
        if (changes[SHOW_SPEEDS_KEY] && changes[SHOW_SPEEDS_KEY].newValue) {
          state.showSpeeds = changes[SHOW_SPEEDS_KEY].newValue;
        }
        if (changes[AD_BLOCK_KEY]) {
          syncAdBlockState(changes[AD_BLOCK_KEY].newValue);
          runAdGuard(findAllVideos(document));
        }
        if (changes[ADS_BLOCKED_KEY] && typeof changes[ADS_BLOCKED_KEY].newValue === 'number') {
          state.adsBlockedCount = Math.max(state.adsBlockedCount, changes[ADS_BLOCKED_KEY].newValue);
        }
        if (changes[ENABLED_KEY]) {
          state.enabled = changes[ENABLED_KEY].newValue !== false;
        }
        if (changes[STORAGE_KEY]) {
          state.desiredSpeed = sanitizeSpeed(changes[STORAGE_KEY].newValue);
          if (state.showKey === 'global') {
            state.globalSpeed = state.desiredSpeed;
          }
        }
        if (changes[STORAGE_KEY] || changes[ENABLED_KEY]) {
          const nextEffective = resolveEffectiveSpeed(state.enabled, state.desiredSpeed);
          if (Math.abs(nextEffective - state.speed) > EPSILON) {
            setSpeed(state.desiredSpeed, { persist: false, showToast: true, enabled: state.enabled });
          } else {
            renderOverlay();
          }
        }
      });
    }
  } catch (err) {
    console.warn('[HotstarSpeed] storage.onChanged listener failed:', err);
  }

  // --- Initial Boot ---
  renderOverlay();
  syncAdBlockState(true);
  storageGet([STORAGE_KEY, LAST_SPEED_KEY, ENABLED_KEY, SHOW_SPEEDS_KEY, AD_BLOCK_KEY, ADS_BLOCKED_KEY], (res) => {
    if (res[LAST_SPEED_KEY] !== undefined) {
      state.lastNonDefaultSpeed = sanitizeSpeed(res[LAST_SPEED_KEY]);
    }
    if (res[SHOW_SPEEDS_KEY] && typeof res[SHOW_SPEEDS_KEY] === 'object') {
      state.showSpeeds = res[SHOW_SPEEDS_KEY];
    }
    if (typeof res[ADS_BLOCKED_KEY] === 'number' && Number.isFinite(res[ADS_BLOCKED_KEY])) {
      state.adsBlockedCount = Math.max(0, Math.floor(res[ADS_BLOCKED_KEY]));
    }
    syncAdBlockState(res[AD_BLOCK_KEY] !== false);
    const enabled = res[ENABLED_KEY] !== false;
    state.globalSpeed = sanitizeSpeed(res[STORAGE_KEY]);
    const initialSpeed =
      state.showKey !== 'global' && state.showSpeeds[state.showKey] !== undefined
        ? state.showSpeeds[state.showKey]
        : state.globalSpeed;
    setSpeed(initialSpeed, { persist: false, showToast: false, enabled });
    syncVideos();
  });
})();
