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
    EPSILON,
    sanitizeSpeed,
    formatSpeed,
    resolveEffectiveSpeed
  } = core;

  const presetsContainer = document.getElementById('presets');
  const currentBadge = document.getElementById('current-badge');
  const statusDot = document.getElementById('status-dot');
  const powerToggle = document.getElementById('power-toggle');
  const quickToggle = document.getElementById('quick-toggle');
  const statusMsg = document.getElementById('status-msg');
  const buttons = new Map();

  let savedSpeed = DEFAULT_SPEED;
  let isEnabled = true;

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

  function render() {
    const effective = resolveEffectiveSpeed(isEnabled, savedSpeed);
    currentBadge.textContent = isEnabled ? formatSpeed(effective) : 'Off (1x)';
    currentBadge.classList.toggle('paused', !isEnabled);
    statusDot.classList.toggle('boosted', isEnabled && Math.abs(effective - DEFAULT_SPEED) > EPSILON);

    powerToggle.setAttribute('aria-checked', String(isEnabled));
    presetsContainer.classList.toggle('disabled', !isEnabled);

    const isTwoX = isEnabled && Math.abs(effective - 2) <= EPSILON;
    quickToggle.textContent = isTwoX ? 'Back to 1x' : '1x ↔ 2x';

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
      chrome.storage.local.set(payload, () => {
        if (chrome.runtime?.lastError) {
          statusMsg.textContent = `Could not save speed: ${chrome.runtime.lastError.message}`;
        }
      });
    } catch (err) {
      statusMsg.textContent = 'Storage unavailable.';
      console.warn('[HotstarSpeed] popup storage.set failed:', err);
    }

    pushToActiveTab(savedSpeed, isEnabled);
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

  render();

  try {
    chrome.storage.local.get([STORAGE_KEY, ENABLED_KEY], (res) => {
      if (chrome.runtime?.lastError) {
        statusMsg.textContent = `Could not load saved speed: ${chrome.runtime.lastError.message}`;
        return;
      }
      savedSpeed = sanitizeSpeed(res?.[STORAGE_KEY]);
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
