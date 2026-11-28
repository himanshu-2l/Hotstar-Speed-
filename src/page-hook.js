(function () {
  'use strict';

  if (globalThis.__hsPageHookInstalled) {
    return;
  }
  globalThis.__hsPageHookInstalled = true;

  const EPSILON = 0.001;

  // --- 1. PlaybackRate Lock ---

  const proto = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null;
  const rateDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'playbackRate') : null;
  const defaultRateDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'defaultPlaybackRate') : null;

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

  function isAdBlockActive() {
    return document.documentElement?.dataset?.hsAdBlock !== '0';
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
    if (!video || speed === null || video.dataset?.hsIsAd === '1') {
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
      if (rateDesc?.get && rateDesc?.set) {
        if (Math.abs(rateDesc.get.call(video) - speed) > EPSILON) {
          rateDesc.set.call(video, speed);
        }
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

  if (proto && rateDesc && rateDesc.get && rateDesc.set) {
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
  }

  if (proto && defaultRateDesc && defaultRateDesc.get && defaultRateDesc.set) {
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

  // --- 2. Zero-Stall Ad Payload Pruner & VAST Stubber ---

  const DELETE_AD_KEYS = new Set([
    'intervention_data',
    'interventionData',
    'adConfig',
    'ads_config',
    'daiConfig',
    'ssaiConfig',
    'ad_tag_url',
    'adTagUrl',
    'vastUrl',
    'vmapUrl'
  ]);

  const ARRAY_AD_KEYS = new Set([
    'ad_breaks',
    'adBreaks',
    'interventions',
    'ad_pods',
    'adPods'
  ]);

  function notifyAdBlocked(count) {
    if (!count || count <= 0) {
      return;
    }
    try {
      window.dispatchEvent(new CustomEvent('hs-ad-blocked', { detail: count }));
    } catch (_err) {
      // Ignore
    }
  }

  function pruneAdObject(node) {
    if (!node || typeof node !== 'object') {
      return 0;
    }
    let removed = 0;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        removed += pruneAdObject(node[i]);
      }
      return removed;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (DELETE_AD_KEYS.has(key)) {
        if (node[key] !== undefined && node[key] !== null) {
          delete node[key];
          removed += 1;
        }
        continue;
      }
      if (ARRAY_AD_KEYS.has(key)) {
        if (Array.isArray(node[key])) {
          if (node[key].length > 0) {
            node[key] = [];
            removed += 1;
          }
        } else if (node[key] !== undefined && node[key] !== null) {
          delete node[key];
          removed += 1;
        }
        continue;
      }
      const child = node[key];
      if (child && typeof child === 'object') {
        removed += pruneAdObject(child);
      }
    }

    return removed;
  }

  function resolveUrlString(input) {
    try {
      if (typeof input === 'string') {
        return input;
      }
      if (input && typeof input.url === 'string') {
        return input.url;
      }
    } catch (_err) {
      // Ignore
    }
    return '';
  }

  function isMediaOrDrmUrl(url) {
    if (!url) {
      return false;
    }
    if (/\.(m4s|m4a|mp4|ts|m3u8|mpd|vtt|srt|png|jpe?g|webp|gif|svg|woff2?|css|js)(\?|#|$)/i.test(url)) {
      return true;
    }
    return /\/(widevine|fairplay|playready|drm|license)\b/i.test(url);
  }

  function isVastOrAdTagUrl(url) {
    if (!url) {
      return false;
    }
    if (/pubads\.g\.doubleclick\.net\/gampad\//i.test(url)) {
      return true;
    }
    if (/securepubads\.g\.doubleclick\.net\/gampad\//i.test(url)) {
      return true;
    }
    if (/pagead2\.googlesyndication\.com\/pagead\//i.test(url)) {
      return true;
    }
    if (/bifrost-api\.hotstar\.com\/v\d+\/events\/track\/ct_impression/i.test(url)) {
      return true;
    }
    return /\/(vast|vmap)(\?|$|\.)/i.test(url);
  }

  function isHotstarApiUrl(url) {
    if (!url || isMediaOrDrmUrl(url)) {
      return false;
    }
    if (url.startsWith('/')) {
      return true;
    }
    return /^https?:\/\/([^/]+\.)?(hotstar|jiohotstar)\.com\//i.test(url);
  }

  function extractJsonTextCandidate(text) {
    if (!text || typeof text !== 'string') {
      return null;
    }
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return null;
    }
    return trimmed;
  }

  // Wrap window.fetch safely
  if (typeof window.fetch === 'function' && typeof Response === 'function') {
    const origFetch = window.fetch;
    window.fetch = async function (input, init) {
      const url = resolveUrlString(input);

      if (isAdBlockActive() && isVastOrAdTagUrl(url)) {
        notifyAdBlocked(1);
        const isHotstarTrack = /bifrost-api\.hotstar\.com/i.test(url);
        return new Response(isHotstarTrack ? '{}' : '<VAST version="3.0"/>', {
          status: 200,
          headers: {
            'Content-Type': isHotstarTrack ? 'application/json' : 'application/xml'
          }
        });
      }

      const response = await origFetch.apply(this, arguments);
      if (
        !isAdBlockActive() ||
        !isHotstarApiUrl(url) ||
        !response ||
        !response.ok ||
        response.status === 204 ||
        response.status === 205 ||
        response.status === 304
      ) {
        return response;
      }

      try {
        const contentType =
          response.headers && typeof response.headers.get === 'function'
            ? (response.headers.get('content-type') || '').toLowerCase()
            : '';
        if (contentType && !contentType.includes('json')) {
          return response;
        }

        const cloned = response.clone();
        const text = await cloned.text();
        const candidate = extractJsonTextCandidate(text);
        if (!candidate) {
          return response;
        }

        const parsed = JSON.parse(candidate);
        const removed = pruneAdObject(parsed);
        if (removed <= 0) {
          return response;
        }

        notifyAdBlocked(removed);
        return new Response(JSON.stringify(parsed), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers
        });
      } catch (_err) {
        return response;
      }
    };
  }

  // Wrap XMLHttpRequest safely (never touching binary arraybuffer/blob DRM or media chunks)
  if (typeof XMLHttpRequest === 'function') {
    const xhrProto = XMLHttpRequest.prototype;
    const origOpen = xhrProto.open;
    const origSend = xhrProto.send;
    const responseTextDesc = Object.getOwnPropertyDescriptor(xhrProto, 'responseText');
    const responseDesc = Object.getOwnPropertyDescriptor(xhrProto, 'response');

    xhrProto.open = function (_method, url) {
      this._hsUrl = typeof url === 'string' ? url : '';
      return origOpen.apply(this, arguments);
    };

    xhrProto.send = function () {
      const url = this._hsUrl || '';
      if (isAdBlockActive() && isHotstarApiUrl(url) && responseTextDesc?.get && responseDesc?.get) {
        let cached = null;
        let processed = false;

        const getPruned = () => {
          if (processed) {
            return cached;
          }
          if (this.readyState !== 4) {
            return null;
          }
          const rType = this.responseType || '';
          if (rType === 'arraybuffer' || rType === 'blob' || rType === 'document') {
            processed = true;
            return null;
          }
          processed = true;
          try {
            if (rType === 'json') {
              const obj = responseDesc.get.call(this);
              if (obj && typeof obj === 'object') {
                const removed = pruneAdObject(obj);
                if (removed > 0) {
                  notifyAdBlocked(removed);
                }
                cached = { json: obj, text: null };
                return cached;
              }
              return null;
            }
            const rawText = responseTextDesc.get.call(this);
            const candidate = extractJsonTextCandidate(rawText);
            if (!candidate) {
              return null;
            }
            const parsed = JSON.parse(candidate);
            const removed = pruneAdObject(parsed);
            if (removed <= 0) {
              return null;
            }
            notifyAdBlocked(removed);
            cached = { json: parsed, text: JSON.stringify(parsed) };
            return cached;
          } catch (_err) {
            return null;
          }
        };

        try {
          Object.defineProperty(this, 'responseText', {
            configurable: true,
            get: () => {
              const p = getPruned();
              if (p && p.text !== null) {
                return p.text;
              }
              return responseTextDesc.get.call(this);
            }
          });
          Object.defineProperty(this, 'response', {
            configurable: true,
            get: () => {
              const p = getPruned();
              if (p) {
                return (this.responseType || '') === 'json' ? p.json : (p.text ?? responseDesc.get.call(this));
              }
              return responseDesc.get.call(this);
            }
          });
        } catch (_err) {
          // Ignore if XHR instance properties cannot be redefined
        }
      }
      return origSend.apply(this, arguments);
    };
  }
})();
