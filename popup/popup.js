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
    EPSILON,
    sanitizeSpeed,
    formatSpeed
  } = core;

  const presetsContainer = document.getElementById('presets');
  const currentBadge = document.getElementById('current-badge');
  const statusMsg = document.getElementById('status-msg');
  const buttons = new Map();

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

  function render(speed) {
    const currentSpeed = sanitizeSpeed(speed);
    currentBadge.textContent = formatSpeed(currentSpeed);
    currentBadge.classList.toggle('boosted', Math.abs(currentSpeed - DEFAULT_SPEED) > EPSILON);

    for (const [preset, btn] of buttons.entries()) {
      const isActive = Math.abs(currentSpeed - preset) <= EPSILON;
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

  function pushToActiveTab(speed) {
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

      if (chrome.scripting?.executeScript) {
        chrome.scripting.executeScript(
          {
            target: { tabId: tab.id, allFrames: true },
            world: 'MAIN',
            func: applySpeedInPageMainWorld,
            args: [speed]
          },
          () => void chrome.runtime?.lastError
        );
      }

      chrome.tabs.sendMessage(tab.id, { type: 'HS_SET_SPEED', speed }, () => {
        if (chrome.runtime?.lastError && chrome.scripting?.executeScript) {
          // Tab was open before extension install/reload — inject scripts on the fly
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

  function saveSpeed(speed) {
    const clean = sanitizeSpeed(speed);
    const payload = { [STORAGE_KEY]: clean };
    if (Math.abs(clean - DEFAULT_SPEED) > EPSILON) {
      payload[LAST_SPEED_KEY] = clean;
    }

    render(clean);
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

    pushToActiveTab(clean);
  }

  for (const preset of SPEED_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = formatSpeed(preset);
    btn.dataset.speed = String(preset);
    btn.addEventListener('click', () => saveSpeed(preset));
    presetsContainer.appendChild(btn);
    buttons.set(preset, btn);
  }

  render(DEFAULT_SPEED);

  try {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      if (chrome.runtime?.lastError) {
        statusMsg.textContent = `Could not load saved speed: ${chrome.runtime.lastError.message}`;
        return;
      }
      render(sanitizeSpeed(res?.[STORAGE_KEY]));
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[STORAGE_KEY]) {
        render(sanitizeSpeed(changes[STORAGE_KEY].newValue));
      }
    });
  } catch (err) {
    statusMsg.textContent = 'Storage unavailable.';
    console.warn('[HotstarSpeed] popup storage.get failed:', err);
  }
})();
