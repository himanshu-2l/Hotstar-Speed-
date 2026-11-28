# Hotstar Speed+ v1.2 — Deep Plan & CEO Review (Ad Blocker + Playback Suite)

**Mode:** Selective Expansion (Karpathy-scoped: minimum code, zero playback breakage)
**Target:** `*.hotstar.com` & `*.jiohotstar.com` (Chrome/Edge/Brave MV3)

---

## Step 0: Deep Technical Reasoning on Hotstar / JioHotstar Ads

### 0A. Why Naive Ad Blockers Fail on Hotstar
Hotstar/JioHotstar serves ads through three distinct paths:
1. **Player Config / Intervention JSON (VOD shows like *Bigg Boss*, *Roadies*):** BFF API responses embed `intervention_data` (e.g. `success.page.spaces.player.widget_wrappers[].widget.data.intervention_data`), `ad_breaks`, and VAST URLs telling the player when to pause the show and inject an ad pod.
2. **External Ad Tags (Google IMA / DoubleClick VAST/VMAP):** Blocking `imasdk.googleapis.com` or `doubleclick.net` via `declarativeNetRequest` frequently stalls the player on an infinite loading spinner because IMA callbacks never resolve.
3. **Server-Side Ad Insertion (SSAI — Live & Stitched Streams):** Ads are stitched directly into the CDN media manifest (`.m3u8`/`.mpd`). Blocking CDN chunks breaks the video stream.

### 0B. 3-Layer Zero-Stall Ad Blocker Architecture

```text
[Hotstar API JSON] ---> fetch / XHR hook (MAIN world) ---> prune intervention_data & ad_breaks ---> 0 scheduled VOD ads
[VAST / VMAP URL]  ---> fetch hook (MAIN world)       ---> return 200 <VAST version="3.0"/>      ---> IMA resolves in 0ms (no hang)
[SSAI / Ad DOM]    ---> content.js DOM Ad-Guard       ---> click Skip Ad, auto-mute, 16x CSAI ad -> restores mute & speed after
```

### Failure Modes & Safety Guards
| Failure Mode | Trigger | Mitigation |
|---|---|---|
| Slowing down 4K video / breaking DRM | Reading `.m4s`/`.ts`/Widevine `fetch` or `arraybuffer` XHR | Strict URL & `responseType` bypass before touching any body |
| Infinite spinner on IMA ad request | Hard-blocking `imasdk` or VAST | Keep `imasdk` script intact; return empty `<VAST version="3.0"/>` (200 OK) for VAST tag fetches |
| Crashing player on deleted array key | Player calls `.map()` on `ad_breaks` | Replace array ad fields (`ad_breaks`, `adBreaks`, `interventions`) with `[]`; delete object fields (`intervention_data`) |
| False-positive ad match on "Roadies" | Naive `[class*="ad"]` substring selector | Use strict selectors (`[data-testid^="ad-media"]`, `[data-testid="ad-skip-button"]`, exact `Skip Ad` button text) |
| User wants ads back / stream quirk | Rare title incompatibility | Instant `Ad Block` toggle switch in popup (`adBlockEnabled`, default `true`) |
