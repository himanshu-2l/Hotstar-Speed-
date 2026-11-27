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
    EPSILON,
    sanitizeSpeed,
    formatSpeed,
    stepSpeed,
    toggleResetSpeed,
    isEditableTarget,
    applySpeedToVideo,
    findAllVideos,
    isMainPlayerVideo
  } = core;

  const state = {
    speed: DEFAULT_SPEED,
    lastNonDefaultSpeed: 1.5,
    menuOpen: false,
    hovered: false,
    activeVideo: null
  };

  const trackedVideos = new WeakSet();
  let hideTimer = null;
  let toastTimer = null;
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
      border-radius: 999px;
      background: rgba(15, 16, 20, 0.84);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    .hs-trigger {
      appearance: none;
      border: none;
      background: transparent;
      color: #f4f6fb;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.02em;
      padding: 5px 10px;
      border-radius: 999px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: background 120ms ease, color 120ms ease;
    }
    .hs-trigger:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .hs-trigger.boosted {
      color: #38bdf8;
    }
    .hs-presets {
      display: none;
      align-items: center;
      gap: 3px;
      padding-right: 2px;
    }
    .hs-bar.open .hs-presets {
      display: inline-flex;
    }
    .hs-btn {
      appearance: none;
      border: none;
      background: transparent;
      color: #cbd5e1;
      font-size: 12px;
      font-weight: 600;
      padding: 5px 9px;
      border-radius: 999px;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease, transform 80ms ease;
    }
    .hs-btn:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .hs-btn:active {
      transform: scale(0.96);
    }
    .hs-btn.active {
      background: linear-gradient(135deg, #0ea5e9, #2563eb);
      color: #ffffff;
      box-shadow: 0 2px 8px rgba(14, 165, 233, 0.4);
    }
    .hs-toast {
      opacity: 0;
      transform: translateY(-4px);
      transition: opacity 160ms ease, transform 160ms ease;
      background: rgba(15, 16, 20, 0.88);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 700;
      pointer-events: none;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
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

  function flashToast(speed) {
    toastEl.textContent = `Speed: ${formatSpeed(speed)}`;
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

  // --- Video Binding & Speed Enforcement ---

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
      if (applySpeedToVideo(video, state.speed)) {
        syncMainWorldHook(state.speed);
      }
    };

    for (const evt of ['play', 'playing', 'loadedmetadata', 'durationchange', 'canplay', 'seeked', 'emptied']) {
      video.addEventListener(evt, enforce);
    }

    video.addEventListener('timeupdate', () => {
      if (Math.abs(video.playbackRate - state.speed) > EPSILON) {
        enforce();
      }
    });

    video.addEventListener('ratechange', () => {
      if (Math.abs(video.playbackRate - state.speed) > EPSILON) {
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

  function syncVideos() {
    syncRaf = null;
    const videos = findAllVideos(document);
    for (const video of videos) {
      bindVideo(video);
      applySpeedToVideo(video, state.speed);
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
    const { persist = true, showToast = false } = options;
    const clean = sanitizeSpeed(nextSpeed);

    if (Math.abs(clean - DEFAULT_SPEED) > EPSILON) {
      state.lastNonDefaultSpeed = clean;
    }
    state.speed = clean;

    const videos = findAllVideos(document);
    for (const video of videos) {
      applySpeedToVideo(video, clean);
    }
    syncMainWorldHook(clean);

    renderOverlay();

    if (persist) {
      storageSet({
        [STORAGE_KEY]: clean,
        [LAST_SPEED_KEY]: state.lastNonDefaultSpeed
      });
    }

    if (showToast && state.activeVideo) {
      flashToast(clean);
    }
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
      setSpeed(stepSpeed(state.speed, +1), { persist: true, showToast: true });
    } else if (e.key === '[') {
      e.preventDefault();
      e.stopPropagation();
      setSpeed(stepSpeed(state.speed, -1), { persist: true, showToast: true });
    } else if (e.key === '\\') {
      e.preventDefault();
      e.stopPropagation();
      const { next, lastNonDefault } = toggleResetSpeed(state.speed, state.lastNonDefaultSpeed);
      state.lastNonDefaultSpeed = lastNonDefault;
      setSpeed(next, { persist: true, showToast: true });
    }
  }, true);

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
    for (const video of videos) {
      bindVideo(video);
      if (applySpeedToVideo(video, state.speed)) {
        syncMainWorldHook(state.speed);
      }
    }
  }, 500);

  // Direct message listener from toolbar popup for instant feedback
  try {
    if (chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg && msg.type === 'HS_SET_SPEED') {
          setSpeed(msg.speed, { persist: false, showToast: true });
          sendResponse?.({ ok: true, speed: state.speed });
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
        if (changes[STORAGE_KEY]) {
          const updated = sanitizeSpeed(changes[STORAGE_KEY].newValue);
          if (Math.abs(updated - state.speed) > EPSILON) {
            setSpeed(updated, { persist: false, showToast: true });
          }
        }
      });
    }
  } catch (err) {
    console.warn('[HotstarSpeed] storage.onChanged listener failed:', err);
  }

  // --- Initial Boot ---
  renderOverlay();
  storageGet([STORAGE_KEY, LAST_SPEED_KEY], (res) => {
    if (res[LAST_SPEED_KEY] !== undefined) {
      state.lastNonDefaultSpeed = sanitizeSpeed(res[LAST_SPEED_KEY]);
    }
    const initialSpeed = sanitizeSpeed(res[STORAGE_KEY]);
    setSpeed(initialSpeed, { persist: false, showToast: false });
    syncVideos();
  });
})();
