# Hotstar Playback Speed Controller — Plan & CEO Review

**Mode:** Selective Expansion (approved)
**Target:** Chromium Manifest V3 (Chrome / Edge / Brave) on `*.hotstar.com` and `*.jiohotstar.com`
**Presets:** `1x`, `1.25x`, `1.5x`, `1.7x`, `2.0x`

---

## Step 0: Scope & Premise

### 0A. Premise Challenge
- **Real problem:** Hotstar / JioHotstar's web player has no playback speed control, forcing viewers of long-form episodic content (e.g., *Bigg Boss*, *Roadies*) to watch at `1x`.
- **Direct solution:** Control the underlying HTML5 `<video>.playbackRate` directly from an isolated MV3 content script + Shadow DOM player overlay + toolbar popup, persisted in `chrome.storage.local`.

### 0B. Existing Leverage
- Greenfield workspace (`hotstar player extension`).
- Platform primitives: `HTMLMediaElement.playbackRate` (Chromium preserves pitch automatically via `preservesPitch = true`), Shadow DOM for CSS isolation, `MutationObserver` + media events for SPA/player resilience, `chrome.storage.local` + `onChanged` for cross-tab/popup sync without needing a background service worker.
- Zero runtime npm dependencies, zero build step — loads directly as an unpacked extension.

### 0C. 12-Month Trajectory
```text
CURRENT STATE                     THIS PLAN                              12-MONTH IDEAL
Stuck at 1x on Hotstar/JioHotstar -> MV3 extension with 1x/1.25x/1.5x/   -> Seamless native-feeling speed +
(no speed UI, resets on swap)       1.7x/2.0x pill, hotkeys, popup,         per-show memory + ad-aware rate
                                    episode persistence & fullscreen fix     switching
```

### 0D/0G. Accepted Scope vs Deferred
| Item | Status | Notes |
|---|---|---|
| Speed presets `1x`, `1.25x`, `1.5x`, `1.7x`, `2.0x` | **ACCEPTED** | Exact requested speeds |
| Persistent speed across episodes & tabs | **ACCEPTED** | `chrome.storage.local` + `onChanged` |
| Shadow-DOM floating pill (auto-hides, fullscreen-safe) | **ACCEPTED** | Reparents on `fullscreenchange` |
| Keyboard shortcuts (`[`, `]`, `\`) | **ACCEPTED** | Ignored inside inputs/modifiers |
| Toolbar popup UI | **ACCEPTED** | Quick preset grid + shortcut legend |
| Ad-aware speed reset / custom 0.5x–4x slider | **DEFERRED** | Can be added later without breaking core |

---

## Architecture & Data Flow

```text
  [Popup UI]  ----(writes playbackSpeed)---->  [chrome.storage.local]
                                                        |
                                            (onChanged / initial load)
                                                        v
  [Hotkeys / Pill UI] ---> [Content Script] ---> [speed-core.js]
                                |                       |
                     (MutationObserver +          (validate & clamp
                      media/fullscreen             [0.25..4.0],
                      event listeners)             guard feedback loop)
                                |                       |
                                v                       v
                        [Active <video>] <---- video.playbackRate = speed
```

### Failure Modes & Mitigations
| Failure Mode | Trigger | Mitigation |
|---|---|---|
| Player resets speed to `1x` | Ad transition, quality switch, next episode | Re-apply on `playing`, `loadedmetadata`, `ratechange` (with epsilon guard), plus lightweight fallback check |
| Overlay disappears in fullscreen | Hotstar calls `container.requestFullscreen()` | `fullscreenchange` listener moves host into `document.fullscreenElement` |
| Click on speed pill pauses video | Event bubbles to Hotstar player click handler | `stopPropagation()` on `click`, `dblclick`, `mousedown`, `pointerdown` |
| Shortcuts trigger while searching | User types `[`, `]`, `\` in search box | Ignore when `target` is `INPUT`, `TEXTAREA`, `SELECT`, or `isContentEditable` |
| Preview thumbnails get overlay | Hover preview `<video>` on browse page | Only attach overlay to main player video (`width >= 300 && height >= 160` or fullscreen) |
| Corrupted storage value | Manual edit or invalid state | `sanitizeSpeed()` validates finite number in `[0.25, 4.0]`, falls back to `1` |
| `chrome.storage` failure | Quota/context invalidated on extension reload | Catch storage errors, log warning, keep working with in-memory speed |

### Security & Permissions
- `permissions`: `["storage"]` only (least privilege — no `tabs`, no `scripting`, no `cookies`, no network calls).
- Content scripts restricted strictly to `https://*.hotstar.com/*` and `https://*.jiohotstar.com/*`.
- No `innerHTML` with dynamic data, no `eval`.

---

## Verification Criteria
1. **Automated Unit + Simulated DOM Tests (`node --test`)**:
   - `sanitizeSpeed` handles valid presets, `NaN`, `null`, `undefined`, strings, out-of-range numbers.
   - `stepSpeed` steps cleanly up/down through `[1, 1.25, 1.5, 1.7, 2]` and clamps at ends.
   - `toggleResetSpeed` toggles between `1` and last non-1x speed.
   - `isEditableTarget` blocks shortcuts on `input`, `textarea`, `select`, and `contentEditable`.
   - `applySpeedToVideo` enforces `playbackRate` without infinite `ratechange` loop, preserves pitch (`preservesPitch = true`), and re-applies when player resets rate to `1`.
   - `manifest.json` JSON validity, MV3 schema fields, and required assets exist on disk.
2. **Manual Browser Smoke Test**: Load unpacked in `chrome://extensions` and verify on `hotstar.com` / `jiohotstar.com` in normal + fullscreen mode.
