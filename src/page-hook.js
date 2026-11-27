(function () {
  'use strict';

  if (globalThis.__hsPageHookInstalled) {
    return;
  }
  globalThis.__hsPageHookInstalled = true;

  const proto = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null;
  if (!proto) {
    return;
  }

  const rateDesc = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
  const defaultRateDesc = Object.getOwnPropertyDescriptor(proto, 'defaultPlaybackRate');
  if (!rateDesc || !rateDesc.get || !rateDesc.set) {
    return;
  }

  const EPSILON = 0.001;
  let targetSpeed = null;

  function readTargetFromDataset() {
    const raw = document.documentElement?.dataset?.hsTargetSpeed;
    if (!raw) {
      return null;
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0.25 || num > 4.0) {
      return null;
    }
    return Math.round(num * 100) / 100;
  }

  function findVideosDeep(root, out = []) {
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
        findVideosDeep(all[i].shadowRoot, out);
      }
    }
    return out;
  }

  function applyNative(video, speed) {
    if (!video || speed === null) {
      return;
    }
    try {
      if ('preservesPitch' in video && video.preservesPitch === false) {
        video.preservesPitch = true;
      }
      if (defaultRateDesc?.get && defaultRateDesc?.set) {
        if (Math.abs(defaultRateDesc.get.call(video) - speed) > EPSILON) {
          defaultRateDesc.set.call(video, speed);
        }
      }
      if (Math.abs(rateDesc.get.call(video) - speed) > EPSILON) {
        rateDesc.set.call(video, speed);
      }
    } catch (_err) {
      // Ignore detached or restricted media elements
    }
  }

  function syncAll() {
    const dsSpeed = readTargetFromDataset();
    if (dsSpeed !== null) {
      targetSpeed = dsSpeed;
    }
    if (targetSpeed === null) {
      return;
    }
    const videos = findVideosDeep(document);
    for (let i = 0; i < videos.length; i++) {
      applyNative(videos[i], targetSpeed);
    }
  }

  Object.defineProperty(proto, 'playbackRate', {
    configurable: true,
    enumerable: rateDesc.enumerable,
    get() {
      return rateDesc.get.call(this);
    },
    set(value) {
      const dsSpeed = readTargetFromDataset();
      if (dsSpeed !== null) {
        targetSpeed = dsSpeed;
      }
      if (targetSpeed !== null && Math.abs(targetSpeed - 1) > EPSILON) {
        rateDesc.set.call(this, targetSpeed);
        return;
      }
      rateDesc.set.call(this, value);
    }
  });

  if (defaultRateDesc && defaultRateDesc.get && defaultRateDesc.set) {
    Object.defineProperty(proto, 'defaultPlaybackRate', {
      configurable: true,
      enumerable: defaultRateDesc.enumerable,
      get() {
        return defaultRateDesc.get.call(this);
      },
      set(value) {
        const dsSpeed = readTargetFromDataset();
        if (dsSpeed !== null) {
          targetSpeed = dsSpeed;
        }
        if (targetSpeed !== null && Math.abs(targetSpeed - 1) > EPSILON) {
          defaultRateDesc.set.call(this, targetSpeed);
          return;
        }
        defaultRateDesc.set.call(this, value);
      }
    });
  }

  window.addEventListener('hs-speed-sync', syncAll);
  document.addEventListener('hs-speed-sync', syncAll);
})();
