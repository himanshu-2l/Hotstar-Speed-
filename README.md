<p align="center">
  <img src="assets/banner.jpg" alt="Hotstar Speed+ Banner" width="100%" />
</p>

<h1 align="center">Hotstar Speed+</h1>

<p align="center">
  A lightweight Manifest V3 browser extension that adds persistent playback speed controls (<strong>1x, 1.25x, 1.5x, 1.7x, 2.0x</strong>) to <strong>Hotstar</strong> and <strong>JioHotstar</strong>.
</p>

---

## Why This Exists

Hotstar and JioHotstar's web media player doesn't include a built-in playback speed selector—forcing viewers of long episodic shows (like *Bigg Boss*, *Roadies*, or replays) to watch everything at `1x`. Even simple console snippets often break because the player swaps `<video>` elements between episodes, resets `playbackRate` on player events, or isolates media elements inside Shadow DOMs.

**Hotstar Speed+** solves this cleanly with zero dependencies and a minimal permission footprint.

---

## Features

- **Exact Speed Presets:** One-click switching between `1x`, `1.25x`, `1.5x`, `1.7x`, and `2.0x`.
- **Floating Player Overlay (Shadow DOM):** Subtle top-right pill that auto-hides after mouse inactivity, isolates pointer events (won't pause playback on click), and stays visible in fullscreen.
- **Persistent Across Episodes & Resets:** Hooks `HTMLMediaElement.prototype.playbackRate` & `defaultPlaybackRate` in the page's `MAIN` world (`document_start`) to prevent player scripts from resetting your speed back to `1x`.
- **Shadow DOM & Multi-Frame Support:** Discovers `<video>` elements inside open Shadow DOMs and iframes (`all_frames: true`).
- **Keyboard Shortcuts:**
  - `]` — Step speed up (`1x → 1.25x → 1.5x → 1.7x → 2.0x`)
  - `[` — Step speed down
  - `\` — Toggle between `1x` and your last selected speed
- **Toolbar Popup:** Quick speed switcher synced across tabs via `chrome.storage.local`, with instant push to active Hotstar tabs.

---

## Installation (Load Unpacked)

Works on **Google Chrome**, **Microsoft Edge**, and **Brave**.

1. Clone or download this repository:
   ```bash
   git clone https://github.com/himanshu-2l/Hotstar-Speed-.git
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Turn ON **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned `Hotstar-Speed-` folder.
5. Open `hotstar.com` or `jiohotstar.com`, play any episode, and choose your speed from the top-right player pill, the toolbar popup, or `[` / `]` / `\` shortcuts.

---

## Project Structure

```text
Hotstar-Speed-/
├── manifest.json           # MV3 extension manifest (storage, activeTab, scripting)
├── src/
│   ├── page-hook.js        # MAIN-world document_start hook blocking player rate resets
│   ├── speed-core.js       # Shared presets, validation, Shadow DOM video finder & helpers
│   └── content.js          # Isolated-world Shadow DOM overlay, shortcuts & storage sync
├── popup/
│   ├── popup.html          # Toolbar popup markup
│   ├── popup.css           # Dark UI styling
│   └── popup.js            # Preset switcher & active-tab speed push
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── assets/
│   └── banner.jpg          # Project README banner
└── tests/
    └── speed-core.test.js  # Node.js unit & simulated DOM tests
```

---

## Running Tests

Requires Node.js (v18+):

```bash
node --test tests/speed-core.test.js
```

---

## Privacy & Permissions

- `storage` — Saves your preferred speed locally in `chrome.storage.local`.
- `activeTab` & `scripting` — Applies speed immediately when you click a preset in the toolbar popup on an open Hotstar/JioHotstar tab.
- **Zero tracking, zero analytics, zero external network requests.**
