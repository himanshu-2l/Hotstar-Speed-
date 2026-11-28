# Hotstar Speed+ v1.1 — Deep Plan & CEO Review

**Mode:** Selective Expansion (Karpathy-scoped: minimum code, zero fragile DOM hacks)
**Target:** `*.hotstar.com` & `*.jiohotstar.com` (Chrome/Edge/Brave MV3)

---

## Step 0: Premise & Scope

### 0A. Premise Challenge
- **Problem:** Watching long reality episodes (*Bigg Boss*, *Roadies*) still has friction around:
  1. Switching between shows (`1.7x` for *Bigg Boss*) and movies (`1.0x`) manually.
  2. Hotstar hiding/disabling Picture-in-Picture (`disablePictureInPicture`).
  3. Hotstar's `±10s` arrow keys being too coarse for 30s promo/sponsor skips or 5s missed-dialogue rewinds.
  4. Not knowing how much actual watch time you save at `1.5x` / `1.7x` / `2.0x`.
- **Deferrals (Intentionally Out of Scope):**
  - *Screenshot capture* — Widevine DRM blanks `<canvas>.drawImage(video)`.
  - *Web Audio EQ/Compressor* — `createMediaElementSource` is frequently blocked/muted on EME streams.
  - *Ad-badge DOM scraping* — Fragile across Hotstar UI deploys.

### 0B. Architecture & Data Flow

```text
[URL / SPA Navigation] --> extractShowKey(href) --> showKey ("show:bigg-boss" | "global")
                                                          |
[chrome.storage.local] <--- { showSpeeds, playbackSpeed, speedEnabled }
        |
        +--> [content.js] ---> PiP (P), Seek -5s/+30s (Shift+Arrow), HS_GET_STATUS
        |
        +--> [page-hook.js (MAIN)] ---> HTMLMediaElement.prototype lock
        |
        +--> [popup.js] ---> Displays time-left-at-speed + PiP button + 1x/2x + Power toggle
```

### Failure Modes & Mitigations
| Failure Mode | Trigger | Mitigation |
|---|---|---|
| PiP blocked by browser/DRM | `requestPictureInPicture()` rejects | Catch error, show non-intrusive toast `PiP unavailable`, never crash |
| Live stream seek crash | `video.duration` is `Infinity` or `NaN` | `computeSeekTime` returns `null` when duration isn't finite; no-op safely |
| SPA show change missed | Hotstar uses `history.pushState` | Track `lastHref` inside `syncVideos` + `popstate` listener to reload show speed |
| Unparseable URL | `new URL()` throws | `extractShowKey` catches and returns `'global'` |

---

## Reusable Implementation Prompt

> Extend Hotstar Speed+ (MV3, vanilla JS, zero external dependencies, matte obsidian `#0b0b0d` + `#f3f3ef` + `#e5a00d` UI) with four high-reliability features:
> 1. **Per-show speed memory:** Extract show slug from `/shows/<slug>` URLs (`extractShowKey`), store per-show speeds in `chrome.storage.local` (`showSpeeds`), and re-resolve speed on SPA route changes (`popstate` + `syncVideos`).
> 2. **Picture-in-Picture unlock (`P` key + popup button):** Clear `disablePictureInPicture`, toggle `requestPictureInPicture` / `exitPictureInPicture`, and surface errors via HUD toast.
> 3. **Quick-jump seek (`Shift+ArrowLeft` = `-5s`, `Shift+ArrowRight` = `+30s`):** Clamp strictly to `[0, duration]` and skip safely when duration is non-finite.
> 4. **Time-remaining-at-speed readout:** Query active tab video `{ currentTime, duration }` via `HS_GET_STATUS` and display `Xm left → Ym at Zx` in the popup.
> Keep pure logic in `src/speed-core.js` and cover every new helper and edge case with `node --test`.
