'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const core = require('../src/speed-core.js');

const ROOT = path.resolve(__dirname, '..');

test('SPEED_PRESETS matches exact requested speeds', () => {
  assert.deepEqual(core.SPEED_PRESETS, [1, 1.25, 1.5, 1.7, 2]);
});

test('sanitizeSpeed validates, clamps, and handles invalid inputs', () => {
  assert.equal(core.sanitizeSpeed(1.5), 1.5);
  assert.equal(core.sanitizeSpeed('1.7'), 1.7);
  assert.equal(core.sanitizeSpeed(null), 1);
  assert.equal(core.sanitizeSpeed(undefined), 1);
  assert.equal(core.sanitizeSpeed(''), 1);
  assert.equal(core.sanitizeSpeed(true), 1);
  assert.equal(core.sanitizeSpeed(NaN), 1);
  assert.equal(core.sanitizeSpeed(Infinity), 1);
  assert.equal(core.sanitizeSpeed(-5), 0.25);
  assert.equal(core.sanitizeSpeed(10), 4.0);
  assert.equal(core.sanitizeSpeed(1.7000000000000002), 1.7);
});

test('formatSpeed formats presets cleanly', () => {
  assert.equal(core.formatSpeed(1), '1x');
  assert.equal(core.formatSpeed(1.25), '1.25x');
  assert.equal(core.formatSpeed(1.5), '1.5x');
  assert.equal(core.formatSpeed(1.7), '1.7x');
  assert.equal(core.formatSpeed(2), '2.0x');
});

test('stepSpeed steps up and down through presets and clamps at bounds', () => {
  assert.equal(core.stepSpeed(1, 1), 1.25);
  assert.equal(core.stepSpeed(1.25, 1), 1.5);
  assert.equal(core.stepSpeed(1.5, 1), 1.7);
  assert.equal(core.stepSpeed(1.7, 1), 2);
  assert.equal(core.stepSpeed(2, 1), 2);

  assert.equal(core.stepSpeed(2, -1), 1.7);
  assert.equal(core.stepSpeed(1.7, -1), 1.5);
  assert.equal(core.stepSpeed(1.5, -1), 1.25);
  assert.equal(core.stepSpeed(1.25, -1), 1);
  assert.equal(core.stepSpeed(1, -1), 1);

  assert.equal(core.stepSpeed(1.4, 1), 1.5);
  assert.equal(core.stepSpeed(1.4, -1), 1.25);
});

test('toggleResetSpeed toggles between 1x and last non-1x speed', () => {
  assert.deepEqual(core.toggleResetSpeed(1.7, 1.5), { next: 1, lastNonDefault: 1.7 });
  assert.deepEqual(core.toggleResetSpeed(1, 1.7), { next: 1.7, lastNonDefault: 1.7 });
  assert.deepEqual(core.toggleResetSpeed(1, 1), { next: 1.5, lastNonDefault: 1.5 });
});

test('resolveEffectiveSpeed returns 1x when disabled and sanitized speed when enabled', () => {
  assert.equal(core.resolveEffectiveSpeed(false, 1.7), 1);
  assert.equal(core.resolveEffectiveSpeed(true, 1.7), 1.7);
  assert.equal(core.resolveEffectiveSpeed(undefined, 1.5), 1.5);
});

test('extractShowKey parses show slugs and falls back to global', () => {
  assert.equal(
    core.extractShowKey('https://www.hotstar.com/in/shows/bigg-boss/14545/watch'),
    'show:bigg-boss'
  );
  assert.equal(
    core.extractShowKey('https://www.jiohotstar.com/in/shows/mtv-roadies/1234'),
    'show:mtv-roadies'
  );
  assert.equal(core.extractShowKey('https://www.hotstar.com/in/movies/some-movie/123'), 'global');
  assert.equal(core.extractShowKey('not-a-url'), 'global');
  assert.equal(core.extractShowKey(null), 'global');
});

test('computeSeekTime clamps to [0, duration] and rejects non-finite streams', () => {
  assert.equal(core.computeSeekTime(100, 3600, 30), 130);
  assert.equal(core.computeSeekTime(3590, 3600, 30), 3600);
  assert.equal(core.computeSeekTime(2, 3600, -5), 0);
  assert.equal(core.computeSeekTime(10, Infinity, 30), null);
  assert.equal(core.computeSeekTime(NaN, 100, 30), null);
  assert.equal(core.computeSeekTime(10, 0, 30), null);
});

test('formatTimeRemaining computes adjusted remaining watch time', () => {
  assert.equal(core.formatTimeRemaining(0, 3600, 1), '1h 0m left');
  assert.equal(core.formatTimeRemaining(0, 3600, 2), '1h 0m left → 30m at 2.0x');
  assert.equal(core.formatTimeRemaining(600, 3600, 1.5), '50m left → 33m at 1.5x');
  assert.equal(core.formatTimeRemaining(10, Infinity, 1.5), '');
  assert.equal(core.formatTimeRemaining(3600, 3600, 1.5), '');
});

test('isEditableTarget blocks shortcuts inside form inputs and contenteditable', () => {
  assert.equal(core.isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(core.isEditableTarget({ tagName: 'textarea' }), true);
  assert.equal(core.isEditableTarget({ tagName: 'SELECT' }), true);
  assert.equal(core.isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(
    core.isEditableTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'contenteditable' ? 'true' : null)
    }),
    true
  );
  assert.equal(core.isEditableTarget({ tagName: 'DIV', isContentEditable: false }), false);
  assert.equal(core.isEditableTarget(null), false);
});

test('applySpeedToVideo updates playbackRate and defaultPlaybackRate without infinite loop', () => {
  const video = { playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: false };
  assert.equal(core.applySpeedToVideo(video, 1.5), true);
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.defaultPlaybackRate, 1.5);
  assert.equal(video.preservesPitch, true);

  // Calling again at same target returns false (prevents ratechange loop)
  assert.equal(core.applySpeedToVideo(video, 1.5), false);

  // Simulates Hotstar resetting playbackRate to 1.0 during ad/episode transition
  video.playbackRate = 1;
  assert.equal(core.applySpeedToVideo(video, 1.5), true);
  assert.equal(video.playbackRate, 1.5);

  assert.equal(core.applySpeedToVideo(null, 1.5), false);
});

test('findAllVideos recursively discovers videos inside open Shadow DOMs', () => {
  const shadowVideo = { id: 'shadow-video' };
  const topVideo = { id: 'top-video' };
  const shadowRoot = {
    querySelectorAll: (sel) => (sel === 'video' ? [shadowVideo] : [])
  };
  const hostEl = { shadowRoot };
  const fakeDoc = {
    querySelectorAll: (sel) => {
      if (sel === 'video') return [topVideo];
      if (sel === '*') return [hostEl];
      return [];
    }
  };

  assert.deepEqual(core.findAllVideos(fakeDoc), [topVideo, shadowVideo]);
});

test('page-hook.js blocks Hotstar player resets while honoring targetSpeed', () => {
  const vm = require('node:vm');
  let internalRate = 1;
  let internalDefaultRate = 1;
  const fakeVideo = {};
  function FakeHTMLMediaElement() {}
  Object.defineProperty(FakeHTMLMediaElement.prototype, 'playbackRate', {
    configurable: true,
    enumerable: true,
    get() { return internalRate; },
    set(v) { internalRate = v; }
  });
  Object.defineProperty(FakeHTMLMediaElement.prototype, 'defaultPlaybackRate', {
    configurable: true,
    enumerable: true,
    get() { return internalDefaultRate; },
    set(v) { internalDefaultRate = v; }
  });
  Object.setPrototypeOf(fakeVideo, FakeHTMLMediaElement.prototype);

  const listeners = {};
  const fakeDoc = {
    documentElement: { dataset: {} },
    querySelectorAll: (sel) => (sel === 'video' ? [fakeVideo] : []),
    addEventListener: (evt, fn) => { (listeners[evt] ||= []).push(fn); }
  };
  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    document: fakeDoc,
    window: {
      addEventListener: (evt, fn) => { (listeners[evt] ||= []).push(fn); }
    },
    globalThis: {}
  };
  sandbox.globalThis = sandbox;

  const hookCode = fs.readFileSync(path.join(ROOT, 'src/page-hook.js'), 'utf8');
  vm.runInNewContext(hookCode, sandbox);

  // Content script sets target speed to 1.7 and dispatches hs-speed-sync
  fakeDoc.documentElement.dataset.hsTargetSpeed = '1.7';
  listeners['hs-speed-sync'].forEach((fn) => fn());
  assert.equal(fakeVideo.playbackRate, 1.7);
  assert.equal(fakeVideo.defaultPlaybackRate, 1.7);

  // Hotstar player tries to force playbackRate back to 1.0 -> blocked!
  fakeVideo.playbackRate = 1;
  fakeVideo.defaultPlaybackRate = 1;
  assert.equal(fakeVideo.playbackRate, 1.7);
  assert.equal(fakeVideo.defaultPlaybackRate, 1.7);

  // User switches back to 1x -> allowed!
  fakeDoc.documentElement.dataset.hsTargetSpeed = '1';
  listeners['hs-speed-sync'].forEach((fn) => fn());
  assert.equal(fakeVideo.playbackRate, 1);
  assert.equal(fakeVideo.defaultPlaybackRate, 1);
});

test('detectAdState avoids false positives on Skip Intro / Roadies and detects real ad UI', () => {
  const cleanDoc = {
    querySelector: () => null,
    querySelectorAll: (sel) =>
      sel === 'button' ? [{ textContent: 'Skip Intro' }, { textContent: 'Roadies Episode 4' }] : []
  };
  assert.deepEqual(core.detectAdState(cleanDoc, null), {
    inAd: false,
    skipButton: null,
    adVideo: null
  });

  const skipBtn = { textContent: 'Skip Ad' };
  const adVid = { id: 'csai-ad' };
  const adDoc = {
    querySelector: (sel) => {
      if (sel === '[data-testid="ad-skip-button"]') return null;
      if (sel === '[data-testid*="skip-ad" i]') return null;
      if (sel === '[data-testid^="ad-media"] video') return adVid;
      if (sel.includes('[data-testid^="ad-media"]')) return { id: 'ad-container' };
      return null;
    },
    querySelectorAll: (sel) => (sel === 'button' ? [skipBtn] : [])
  };
  assert.deepEqual(core.detectAdState(adDoc, null), {
    inAd: true,
    skipButton: skipBtn,
    adVideo: adVid
  });
});

test('page-hook.js prunes Hotstar ad payloads, stubs VAST, bypasses DRM/media, and respects toggle', async () => {
  const vm = require('node:vm');

  class FakeResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status ?? 200;
      this.statusText = init.statusText ?? 'OK';
      this.ok = this.status >= 200 && this.status < 300;
      this.headers = init.headers instanceof Map
        ? init.headers
        : new Map(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    }
    clone() {
      return new FakeResponse(this._body, {
        status: this.status,
        statusText: this.statusText,
        headers: this.headers
      });
    }
    async text() {
      return typeof this._body === 'string' ? this._body : JSON.stringify(this._body);
    }
  }

  let fetchCalls = 0;
  let blockedEvents = 0;
  const drmResponse = new FakeResponse('binary-drm-payload', {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' }
  });

  const fakeDoc = {
    documentElement: { dataset: { hsAdBlock: '1' } },
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  const sandbox = {
    Response: FakeResponse,
    CustomEvent: function (type, opts) {
      this.type = type;
      this.detail = opts?.detail;
    },
    document: fakeDoc,
    window: {
      addEventListener: () => {},
      dispatchEvent: (evt) => {
        if (evt.type === 'hs-ad-blocked') {
          blockedEvents += Number(evt.detail || 0);
        }
      },
      fetch: async (url) => {
        fetchCalls += 1;
        if (url.includes('/drm/widevine')) {
          return drmResponse;
        }
        return new FakeResponse(
          JSON.stringify({
            success: {
              page: {
                spaces: {
                  player: {
                    widget_wrappers: [
                      {
                        widget: {
                          data: {
                            playback_url: 'https://cdn.hotstar.com/ep1.m3u8',
                            intervention_data: { midrolls: [{ offset: 300 }] },
                            ad_breaks: [{ id: 'break-1' }]
                          }
                        }
                      }
                    ]
                  }
                }
              }
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
    },
    globalThis: {}
  };
  sandbox.globalThis = sandbox;

  const hookCode = fs.readFileSync(path.join(ROOT, 'src/page-hook.js'), 'utf8');
  vm.runInNewContext(hookCode, sandbox);

  // 1. Hotstar JSON payload pruning
  const apiRes = await sandbox.window.fetch('https://www.hotstar.com/api/v2/watch');
  const prunedJson = JSON.parse(await apiRes.text());
  const widgetData = prunedJson.success.page.spaces.player.widget_wrappers[0].widget.data;
  assert.equal(widgetData.playback_url, 'https://cdn.hotstar.com/ep1.m3u8');
  assert.equal(widgetData.intervention_data, undefined);
  assert.deepEqual(widgetData.ad_breaks, []);
  assert.ok(blockedEvents >= 2);

  // 2. VAST tag stubbing without hitting network
  const callsBeforeVast = fetchCalls;
  const vastRes = await sandbox.window.fetch('https://pubads.g.doubleclick.net/gampad/ads?sz=640x480');
  assert.equal(fetchCalls, callsBeforeVast);
  assert.equal(vastRes.status, 200);
  assert.equal(await vastRes.text(), '<VAST version="3.0"/>');

  // 3. Binary DRM/media bypass returns original Response instance untouched
  const passedDrm = await sandbox.window.fetch('https://www.hotstar.com/drm/widevine');
  assert.equal(passedDrm, drmResponse);

  // 4. Disabling Ad Block passes Hotstar payload untouched
  fakeDoc.documentElement.dataset.hsAdBlock = '0';
  const unprunedRes = await sandbox.window.fetch('https://www.hotstar.com/api/v2/watch');
  const unprunedJson = JSON.parse(await unprunedRes.text());
  assert.ok(unprunedJson.success.page.spaces.player.widget_wrappers[0].widget.data.intervention_data);
});

test('isMainPlayerVideo filters tiny hover previews and accepts fullscreen/main videos', () => {
  const previewVideo = {
    getBoundingClientRect: () => ({ width: 200, height: 112 })
  };
  const mainVideo = {
    getBoundingClientRect: () => ({ width: 1280, height: 720 })
  };
  const fsContainer = {
    contains: (el) => el === previewVideo
  };

  assert.equal(core.isMainPlayerVideo(previewVideo, null), false);
  assert.equal(core.isMainPlayerVideo(mainVideo, null), true);
  assert.equal(core.isMainPlayerVideo(previewVideo, fsContainer), true);
});

test('manifest.json is valid MV3 and all referenced files exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'scripting']);
  assert.ok(manifest.content_scripts.length >= 2);

  const filesToCheck = [
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((cs) => cs.js)
  ];

  for (const relPath of filesToCheck) {
    const absPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(absPath), `Missing referenced asset: ${relPath}`);
    assert.ok(fs.statSync(absPath).size > 0, `Empty asset: ${relPath}`);
  }
});
