(function () {
  'use strict';

  const core = globalThis.HotstarSpeedCore;
  if (!core) {
    return;
  }

  const {
    SPEED_PRESETS,
    DEFAULT_SPEED,
    STORAGE_KEY,
    LAST_SPEED_KEY,
    ENABLED_KEY,
    SHOW_SPEEDS_KEY,
    EPSILON,
    sanitizeSpeed,
    formatSpeed,
    resolveEffectiveSpeed,
    extractShowKey,
    formatTimeRemaining
  } = core;

  const presetsContainer = document.getElementById('presets');
  const currentBadge = document.getElementById('current-badge');
  const statusDot = document.getElementById('status-dot');
  const powerToggle = document.getElementById('power-toggle');
  const quickToggle = document.getElementById('quick-toggle');
  const pipBtn = document.getElementById('pip-btn');
  const timeLeftEl = document.getElementById('time-left');
  const showLabelEl = document.getElementById('show-label');
  const statusMsg = document.getElementById('status-msg');
  const buttons = new Map();

  let savedSpeed = DEFAULT_SPEED;
  let isEnabled = true;
  let activeShowKey = 'global';
  let activeVideoMeta = null;

  function isHotstarUrl(url) {
    if (!url || typeof url !== 'string') {
      return false;
    }
    try {
      const host = new URL(url).hostname.toLowerCase();
      return (
        host === 'hotstar.com' ||
        host.endsWith('.hotstar.com') ||
        host === 'jiohotstar.com' ||
        host.endsWith('.jiohotstar.com')
      );
    } catch (_err) {
      return false;
    }
  }

  function formatShowLabel(showKey) {
    if (!showKey || showKey === 'global') {
      return 'hotstar.com · jiohotstar.com';
    }
    const slug = showKey.replace(/^show:/, '').replace(/-/g, ' ');
    return `Show: ${slug}`;
  }

  function render() {
    const effective = resolveEffectiveSpeed(isEnabled, savedSpeed);
    currentBadge.textContent = isEnabled ? formatSpeed(effective) : 'Off (1x)';
    currentBadge.classList.toggle('paused', !isEnabled);
    statusDot.classList.toggle('boosted', isEnabled && Math.abs(effective - DEFAULT_SPEED) > EPSILON);

    powerToggle.setAttribute('aria-checked', String(isEnabled));
    presetsContainer.classList.toggle('disabled', !isEnabled);
    showLabelEl.textContent = formatShowLabel(activeShowKey);

    const isTwoX = isEnabled && Math.abs(effective - 2) <= EPSILON;
    quickToggle.textContent = isTwoX ? 'Back to 1x' : '1x ↔ 2x';

    if (activeVideoMeta && activeVideoMeta.duration > 0) {
      timeLeftEl.textContent = formatTimeRemaining(
        activeVideoMeta.currentTime,
        activeVideoMeta.duration,
        effective
      );
    } else {
      timeLeftEl.textContent = '';
    }

    for (const [preset, btn] of buttons.entries()) {
      const isActive = isEnabled && Math.abs(savedSpeed - preset) <= EPSILON;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  function applySpeedInPageMainWorld(speed) {
    const clean = Number(speed);
    if (!Number.isFinite(clean)) {
      return;
    }
    if (document.documentElement) {
      document.documentElement.dataset.hsTargetSpeed = String(clean);
    }
    window.dispatchEvent(new CustomEvent('hs-speed-sync'));

    const proto = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null;
    const rateDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'playbackRate') : null;
    const defDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'defaultPlaybackRate') : null;

    function walkVideos(root, out = []) {
      if (!root || typeof root.querySelectorAll !== 'function') {
        return out;
      }
      const vids = root.querySelectorAll('video');
      for (let i = 0; i < vids.length; i++) {
        out.push(vids[i]);
      }
      const all = root.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          walkVideos(all[i].shadowRoot, out);
        }
      }
      return out;
    }

    const videos = walkVideos(document);
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      try {
        if ('preservesPitch' in v) {
          v.preservesPitch = true;
        }
        if (defDesc?.set) {
          defDesc.set.call(v, clean);
        } else {
          v.defaultPlaybackRate = clean;
        }
        if (rateDesc?.set) {
          rateDesc.set.call(v, clean);
        } else {
          v.playbackRate = clean;
        }
      } catch (_err) {
        // Ignore restricted media element
      }
    }
  }

  function pushToActiveTab(desiredSpeed, enabled) {
    if (!chrome?.tabs?.query) {
      return;
    }
    const effective = resolveEffectiveSpeed(enabled, desiredSpeed);
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime?.lastError || !tabs || !tabs[0]) {
        return;
      }
      const tab = tabs[0];
      if (!isHotstarUrl(tab.url)) {
        return;
      }

      if (chrome.scripting?.executeScript) {
        chrome.scripting.executeScript(
          {
            target: { tabId: tab.id, allFrames: true },
            world: 'MAIN',
            func: applySpeedInPageMainWorld,
            args: [effective]
          },
          () => void chrome.runtime?.lastError
        );
      }

      chrome.tabs.sendMessage(tab.id, { type: 'HS_SET_SPEED', speed: desiredSpeed, enabled }, () => {
        if (chrome.runtime?.lastError && chrome.scripting?.executeScript) {
          chrome.scripting.executeScript(
            {
              target: { tabId: tab.id, allFrames: true },
              world: 'MAIN',
              files: ['src/page-hook.js']
            },
            () => {
              void chrome.runtime?.lastError;
              chrome.scripting.executeScript(
                {
                  target: { tabId: tab.id, allFrames: true },
                  files: ['src/speed-core.js', 'src/content.js']
                },
                () => void chrome.runtime?.lastError
              );
            }
          );
        }
      });
    });
  }

  function persistState(nextSpeed, nextEnabled) {
    savedSpeed = sanitizeSpeed(nextSpeed);
    isEnabled = nextEnabled !== false;

    const payload = {
      [STORAGE_KEY]: savedSpeed,
      [ENABLED_KEY]: isEnabled
    };
    if (Math.abs(savedSpeed - DEFAULT_SPEED) > EPSILON) {
      payload[LAST_SPEED_KEY] = savedSpeed;
    }

    render();
    statusMsg.textContent = '';

    try {
      chrome.storage.local.get([SHOW_SPEEDS_KEY], (res) => {
        if (!chrome.runtime?.lastError && activeShowKey !== 'global') {
          const map = res?.[SHOW_SPEEDS_KEY] && typeof res[SHOW_SPEEDS_KEY] === 'object'
            ? { ...res[SHOW_SPEEDS_KEY] }
            : {};
          map[activeShowKey] = savedSpeed;
          payload[SHOW_SPEEDS_KEY] = map;
        }
        chrome.storage.local.set(payload, () => {
          if (chrome.runtime?.lastError) {
            statusMsg.textContent = `Could not save speed: ${chrome.runtime.lastError.message}`;
          }
        });
      });
    } catch (err) {
      statusMsg.textContent = 'Storage unavailable.';
      console.warn('[HotstarSpeed] popup storage.set failed:', err);
    }

    pushToActiveTab(savedSpeed, isEnabled);
  }

  function fetchActiveTabStatus() {
    if (!chrome?.tabs?.query) {
      return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime?.lastError || !tabs || !tabs[0]) {
        return;
      }
      const tab = tabs[0];
      if (!isHotstarUrl(tab.url)) {
        return;
      }
      activeShowKey = extractShowKey(tab.url);
      render();

      chrome.tabs.sendMessage(tab.id, { type: 'HS_GET_STATUS' }, (res) => {
        if (chrome.runtime?.lastError || !res || !res.ok) {
          return;
        }
        activeVideoMeta = {
          currentTime: res.currentTime,
          duration: res.duration
        };
        if (res.showKey) {
          activeShowKey = res.showKey;
        }
        render();
      });
    });
  }

  for (const preset of SPEED_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = formatSpeed(preset);
    btn.dataset.speed = String(preset);
    btn.addEventListener('click', () => persistState(preset, true));
    presetsContainer.appendChild(btn);
    buttons.set(preset, btn);
  }

  powerToggle.addEventListener('click', () => {
    persistState(savedSpeed, !isEnabled);
  });

  quickToggle.addEventListener('click', () => {
    const effective = resolveEffectiveSpeed(isEnabled, savedSpeed);
    const next = Math.abs(effective - 2) <= EPSILON ? 1 : 2;
    persistState(next, true);
  });

  pipBtn.addEventListener('click', () => {
    if (!chrome?.tabs?.query) {
      return;
    }
    statusMsg.textContent = '';
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime?.lastError || !tabs || !tabs[0] || !isHotstarUrl(tabs[0].url)) {
        statusMsg.textContent = 'Open a Hotstar video tab to use PiP.';
        return;
      }
      chrome.tabs.sendMessage(tabs[0].id, { type: 'HS_TOGGLE_PIP' }, (res) => {
        if (chrome.runtime?.lastError || !res?.ok) {
          statusMsg.textContent = 'PiP unavailable on this stream (refresh tab if needed).';
        }
      });
    });
  });

  render();
  fetchActiveTabStatus();

  try {
    chrome.storage.local.get([STORAGE_KEY, ENABLED_KEY, SHOW_SPEEDS_KEY], (res) => {
      if (chrome.runtime?.lastError) {
        statusMsg.textContent = `Could not load saved speed: ${chrome.runtime.lastError.message}`;
        return;
      }
      const showMap = res?.[SHOW_SPEEDS_KEY];
      if (activeShowKey !== 'global' && showMap && showMap[activeShowKey] !== undefined) {
        savedSpeed = sanitizeSpeed(showMap[activeShowKey]);
      } else {
        savedSpeed = sanitizeSpeed(res?.[STORAGE_KEY]);
      }
      isEnabled = res?.[ENABLED_KEY] !== false;
      render();
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') {
        return;
      }
      if (changes[STORAGE_KEY]) {
        savedSpeed = sanitizeSpeed(changes[STORAGE_KEY].newValue);
      }
      if (changes[ENABLED_KEY]) {
        isEnabled = changes[ENABLED_KEY].newValue !== false;
      }
      render();
    });
  } catch (err) {
    statusMsg.textContent = 'Storage unavailable.';
    console.warn('[HotstarSpeed] popup storage.get failed:', err);
  }
})();
