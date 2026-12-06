# Today Jr! - YouTube WPM Speed Control

[![CI](https://github.com/trevritchie/today-jr/actions/workflows/ci.yml/badge.svg)](https://github.com/trevritchie/today-jr/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-red.svg)](LICENSE)

**Today Jr!** is a Manifest V3 browser extension for **Chrome**, **Brave**, and **Microsoft Edge** that acts like cruise control for YouTube playback speed - keeping speakers moving at your preferred **Words Per Minute (WPM)**.

- **Website & Privacy Policy:** https://trevritchie.github.io/today-jr/
- **Issues & Support:** https://github.com/trevritchie/today-jr/issues

---

## Key Features

- **Research-Backed Default (`190 WPM`):** Defaults to **190 WPM** - calibrated around cognitive & instructional speed-listening research to curb mind-wandering without overloading working-memory retention - with a one-click **Study Sweet Spot** reset pill and 4 presets (`155 Relaxed`, `190 Optimal`, `235 Brisk`, `270 Rapid`).
- **Lookahead WPM Pacing:** Pre-fetches YouTube's timestamped captions (`json3`) and samples an asymmetric `9s` sliding window (`3s` lookback + `6s` lookahead) so playback adapts smoothly as speakers trade turns.
- **Brave Shields Compatible:** Uses YouTube's caption timeline instead of `AudioContext` DSP, so it works cleanly even with strict Brave Shields anti-fingerprinting enabled.
- **Smart Long Pauses:**
  - Micro-pauses (`< 1.5s`) are ignored to keep natural conversational cadence.
  - Short transitions (`1.5s - 3.0s`) hold current speech speed to prevent music tempo warble.
  - Sustained silences (`>= 3.0s`) follow your chosen **Long Pauses** mode:
    - **Natural `1x`** (default)
    - **Skip Dead Air** (configurable **Skip Speed**, `2.20x` default) with **Lookahead Pre-Braking** so playback slows back down _before_ the next spoken syllable arrives.
    - **Hold Speed**
- **Channel Controls (Dark Reader-style):** Set **Global**, customize **This Channel**, or turn Today Jr! **Off** for specific creators.
- **Predicted Finish Time & Lifetime Stats:** Pre-simulates remaining video duration (`MM:SS left`, delta, and finish clock time) for your active WPM/pause settings, persists race-free Today / 7 Days / All-Time savings locally with zero watch history, and includes an opt-in player timestamp readout.
- **Dual Controls & Theme Sync:** Compact speed/WPM pill inside YouTube's player bar (`click` for frosted quick-controls menu, `wheel` for `+/-5 wpm`, `middle-click` On/Off), YouTube-native Dark & Light theme sync in the toolbar popup, remappable shortcuts via Chrome's `commands` API (`Alt+Shift+J`, `Alt+Shift+Up`, `Alt+Shift+Down`), and a first-run welcome page.
- **Thoughtful Safeguards:** Automatically bypasses ads, YouTube `"Music"` videos, `[Music]` caption cues, and yields immediately when you use YouTube's native hold-for-`2x` gesture or manual speed menu.

---

## Architecture Overview

- `src/core/` - Pure TypeScript domain logic (`transcript-parser.ts`, `wpm-sampler.ts`, `speed-controller.ts`, `channel-settings.ts`, `ui-helpers.ts`, `types.ts`).
- `src/shared/` - Throttled, quota-safe `chrome.storage.sync` + `chrome.storage.local` manager (`settings-store.ts`) and dev-only logger (`log.ts`).
- `src/content/` - Dual-world MV3 content scripts (`main-world.ts` passively observes `/api/timedtext` & player metadata; `isolated-world.ts` controls `<video>` & mounts `player-pill.ts`).
- `src/background/service-worker.ts` - Stateless MV3 worker handling onboarding, schema migrations, `chrome.commands`, and toolbar badge readouts.
- `src/popup/` & `src/welcome/` - Toolbar popup and first-run onboarding page.

---

## Development, Testing, & Packaging

```bash
npm install
npm run check          # ESLint + Prettier check + tsc + Vitest unit tests
npm run test:e2e       # Real unpacked MV3 extension E2E + axe-core WCAG 2.2 AA checks
npm run package        # Builds dist/ and outputs today-jr-v<version>.zip
npm run store-assets   # Generates 1280x800 screenshots and promo tiles in store-assets/
```

### Load Unpacked in Chrome / Brave / Edge

1. Run `npm run build`.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode**, click **Load unpacked**, and select `dist/`.

---

## Privacy

Today Jr! runs **100% locally in your browser**. It collects zero personal data, watch history, or analytics, and makes zero requests to external servers. Read the full [Privacy Policy](PRIVACY.md).

## License

[MIT](LICENSE) © 2026 Trevor Ritchie
