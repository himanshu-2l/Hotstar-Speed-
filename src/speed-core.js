(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.HotstarSpeedCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SPEED_PRESETS = Object.freeze([1, 1.25, 1.5, 1.7, 2]);
  const DEFAULT_SPEED = 1;
  const MIN_SPEED = 0.25;
  const MAX_SPEED = 4.0;
  const STORAGE_KEY = 'playbackSpeed';
  const LAST_SPEED_KEY = 'lastNonDefaultSpeed';
  const ENABLED_KEY = 'speedEnabled';
  const SHOW_SPEEDS_KEY = 'showSpeeds';
  const AD_BLOCK_KEY = 'adBlockEnabled';
  const ADS_BLOCKED_KEY = 'adsBlockedCount';
  const EPSILON = 0.001;

  /**
   * Validate and clamp a playback speed into [MIN_SPEED, MAX_SPEED].
   * Falls back to DEFAULT_SPEED on invalid or non-finite values.
   */
  function sanitizeSpeed(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
      return DEFAULT_SPEED;
    }
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) {
      return DEFAULT_SPEED;
    }
    const clamped = Math.min(MAX_SPEED, Math.max(MIN_SPEED, num));
    return Math.round(clamped * 100) / 100;
  }

  /**
   * Format a numeric speed for display (e.g., 1 -> "1x", 2 -> "2.0x", 1.7 -> "1.7x").
   */
  function formatSpeed(speed) {
    const clean = sanitizeSpeed(speed);
    if (clean === 2) {
      return '2.0x';
    }
    return `${clean}x`;
  }

  /**
   * Step up (+1) or down (-1) through SPEED_PRESETS cleanly.
   */
  function stepSpeed(currentSpeed, direction) {
    const current = sanitizeSpeed(currentSpeed);
    if (direction > 0) {
      for (let i = 0; i < SPEED_PRESETS.length; i++) {
        if (SPEED_PRESETS[i] > current + EPSILON) {
          return SPEED_PRESETS[i];
        }
      }
      return SPEED_PRESETS[SPEED_PRESETS.length - 1];
    }
    if (direction < 0) {
      for (let i = SPEED_PRESETS.length - 1; i >= 0; i--) {
        if (SPEED_PRESETS[i] < current - EPSILON) {
          return SPEED_PRESETS[i];
        }
      }
      return SPEED_PRESETS[0];
    }
    return current;
  }

  /**
   * Toggle between 1x and the user's last non-1x speed (defaulting to 1.5x).
   */
  function toggleResetSpeed(currentSpeed, lastNonDefaultSpeed) {
    const current = sanitizeSpeed(currentSpeed);
    const saved = sanitizeSpeed(lastNonDefaultSpeed);
    const fallback = Math.abs(saved - DEFAULT_SPEED) > EPSILON ? saved : 1.5;

    if (Math.abs(current - DEFAULT_SPEED) > EPSILON) {
      return { next: DEFAULT_SPEED, lastNonDefault: current };
    }
    return { next: fallback, lastNonDefault: fallback };
  }

  /**
   * Return true if keyboard events on target belong to a text/form input.
   */
  function isEditableTarget(target) {
    if (!target) {
      return false;
    }
    const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (target.isContentEditable) {
      return true;
    }
    if (typeof target.getAttribute === 'function') {
      const ce = target.getAttribute('contenteditable');
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') {
        return true;
      }
    }
    return false;
  }

  /**
   * Apply targetSpeed to an HTMLMediaElement without causing ratechange loops.
   * Returns true if playbackRate or defaultPlaybackRate was changed.
   */
  function applySpeedToVideo(video, targetSpeed) {
    if (!video || typeof video.playbackRate !== 'number') {
      return false;
    }
    const speed = sanitizeSpeed(targetSpeed);
    let changed = false;
    if ('preservesPitch' in video && video.preservesPitch === false) {
      video.preservesPitch = true;
    }
    if (typeof video.defaultPlaybackRate === 'number' && Math.abs(video.defaultPlaybackRate - speed) > EPSILON) {
      video.defaultPlaybackRate = speed;
      changed = true;
    }
    if (Math.abs(video.playbackRate - speed) > EPSILON) {
      video.playbackRate = speed;
      changed = true;
    }
    return changed;
  }

  /**
   * Collect all <video> elements in root and any open Shadow DOM subtrees.
   */
  function findAllVideos(root, out = []) {
    if (!root || typeof root.querySelectorAll !== 'function') {
      return out;
    }
    const direct = root.querySelectorAll('video');
    for (let i = 0; i < direct.length; i++) {
      out.push(direct[i]);
    }
    const elements = root.querySelectorAll('*');
    for (let i = 0; i < elements.length; i++) {
      if (elements[i].shadowRoot) {
        findAllVideos(elements[i].shadowRoot, out);
      }
    }
    return out;
  }

  /**
   * Heuristic to distinguish the primary player <video> from small hover previews.
   */
  function isMainPlayerVideo(video, fullscreenElement) {
    if (!video) {
      return false;
    }
    if (fullscreenElement && (fullscreenElement === video || fullscreenElement.contains?.(video))) {
      return true;
    }
    if (typeof video.getBoundingClientRect !== 'function') {
      return true;
    }
    const rect = video.getBoundingClientRect();
    return rect.width >= 300 && rect.height >= 160;
  }

  /**
   * Return the effective playback rate given the extension enabled toggle.
   */
  function resolveEffectiveSpeed(enabled, targetSpeed) {
    if (enabled === false) {
      return DEFAULT_SPEED;
    }
    return sanitizeSpeed(targetSpeed);
  }

  /**
   * Extract a stable show key (e.g. "show:bigg-boss") from a Hotstar/JioHotstar URL,
   * or "global" for non-show pages/movies/invalid URLs.
   */
  function extractShowKey(url) {
    if (!url || typeof url !== 'string') {
      return 'global';
    }
    try {
      const pathname = new URL(url).pathname;
      const match = pathname.match(/\/shows\/([^/?#]+)/i);
      if (match && match[1]) {
        return `show:${match[1].toLowerCase()}`;
      }
      return 'global';
    } catch (_err) {
      return 'global';
    }
  }

  /**
   * Compute clamped target currentTime for a relative seek delta (seconds).
   * Returns null if duration is not finite (e.g. live stream) or inputs invalid.
   */
  function computeSeekTime(currentTime, duration, deltaSeconds) {
    if (
      typeof currentTime !== 'number' ||
      typeof duration !== 'number' ||
      typeof deltaSeconds !== 'number' ||
      !Number.isFinite(currentTime) ||
      !Number.isFinite(duration) ||
      !Number.isFinite(deltaSeconds) ||
      duration <= 0
    ) {
      return null;
    }
    return Math.min(duration, Math.max(0, currentTime + deltaSeconds));
  }

  /**
   * Format remaining time at both 1x and current speed (e.g. "42m left -> 25m at 1.7x").
   * Returns "" when duration/currentTime are unavailable or video has ended.
   */
  function formatTimeRemaining(currentTime, duration, speed) {
    if (
      typeof currentTime !== 'number' ||
      typeof duration !== 'number' ||
      !Number.isFinite(currentTime) ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      return '';
    }
    const rawLeft = Math.max(0, duration - currentTime);
    if (rawLeft < 1) {
      return '';
    }
    const cleanSpeed = sanitizeSpeed(speed);
    const adjustedLeft = rawLeft / cleanSpeed;

    function fmtSec(sec) {
      const totalMin = Math.round(sec / 60);
      if (totalMin < 1) {
        return `${Math.max(1, Math.round(sec))}s`;
      }
      const hrs = Math.floor(totalMin / 60);
      const mins = totalMin % 60;
      return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
    }

    if (Math.abs(cleanSpeed - DEFAULT_SPEED) <= EPSILON) {
      return `${fmtSec(rawLeft)} left`;
    }
    return `${fmtSec(rawLeft)} left → ${fmtSec(adjustedLeft)} at ${formatSpeed(cleanSpeed)}`;
  }

  /**
   * Detect active ad UI or Skip Ad controls on Hotstar/JioHotstar without false positives.
   */
  function detectAdState(doc, activeVideo) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return { inAd: false, skipButton: null, adVideo: null };
    }

    let skipButton =
      doc.querySelector('[data-testid="ad-skip-button"]') ||
      doc.querySelector('[data-testid*="skip-ad" i]') ||
      null;

    if (!skipButton && typeof doc.querySelectorAll === 'function') {
      const buttons = doc.querySelectorAll('button');
      for (let i = 0; i < buttons.length; i++) {
        const label = (buttons[i].textContent || '').trim();
        if (/^skip\s+ads?$/i.test(label)) {
          skipButton = buttons[i];
          break;
        }
      }
    }

    const adContainer = doc.querySelector(
      '[data-testid^="ad-media"], [data-testid="ad-container"], [data-testid="ad-countdown"], [aria-label="Advertisement"]'
    );
    const adVideo =
      doc.querySelector('[data-testid^="ad-media"] video') ||
      (activeVideo && typeof activeVideo.closest === 'function' && activeVideo.closest('[data-testid^="ad-media"]')
        ? activeVideo
        : null);

    return {
      inAd: Boolean(adContainer || adVideo || skipButton),
      skipButton,
      adVideo
    };
  }

  return {
    SPEED_PRESETS,
    DEFAULT_SPEED,
    MIN_SPEED,
    MAX_SPEED,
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
    formatTimeRemaining,
    detectAdState,
    isEditableTarget,
    applySpeedToVideo,
    findAllVideos,
    isMainPlayerVideo
  };
});
