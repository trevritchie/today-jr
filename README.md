# Today Jr! - YouTube WPM Speed Control

[![CI](https://github.com/trevritchie/today-jr/actions/workflows/ci.yml/badge.svg)](https://github.com/trevritchie/today-jr/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-red.svg)](LICENSE)

**Today Jr!** is a Manifest V3 browser extension for **Chrome**, **Firefox**, **Brave**, and **Microsoft Edge** that acts like cruise control for video playback speed - keeping speakers moving at your preferred **Words Per Minute (WPM)** on YouTube and any opted-in HTML5 `<video>` site.

- **Website & Privacy Policy:** https://trevritchie.github.io/today-jr/
- **Issues & Support:** https://github.com/trevritchie/today-jr/issues

<p align="center">
  <img src="docs/assets/screenshot-1-player.png" alt="Today Jr! player-bar pill and frosted quick-controls popover" width="760" />
</p>

---

## Supported Browsers

| Browser                      | Minimum Version        | Notes                                            |
| ---------------------------- | ---------------------- | ------------------------------------------------ |
| **Google Chrome / Chromium** | 111+                   | Dedicated service worker build (`dist/`)         |
| **Brave & Microsoft Edge**   | Chromium 111+          | Brave Shields compatible (no `AudioContext` DSP) |
| **Mozilla Firefox Desktop**  | 140+ (and Gecko forks) | Native `browser.*` MV3 build (`dist-firefox/`)   |

---

## Key Features

- **Research-Backed Default (`190 WPM`):** Defaults to **190 WPM** - calibrated around cognitive & instructional speed-listening research to curb mind-wandering without overloading working-memory retention - with a one-click **Study Sweet Spot** reset pill and 4 presets (`155 Relaxed`, `190 Optimal`, `235 Brisk`, `270 Rapid`).
- **Lookahead WPM Pacing:** Pre-fetches timestamped captions and samples an asymmetric `9s` sliding window (`3s` lookback + `6s` lookahead) so playback adapts smoothly as speakers trade turns.
- **Brave Shields & Privacy Compatible:** Uses caption timelines instead of `AudioContext` DSP, so strict anti-fingerprinting privacy shields never interfere.
- **Smart Long Pauses:**
  - Micro-pauses (`< 1.5s`) are ignored to preserve conversational cadence.
  - Short transitions (`1.5s - 3.0s`) hold current speech speed to avoid music tempo warble.
  - Sustained silences (`>= 3.0s`) follow your chosen **Long Pauses** mode: **Natural `1x`** (default), **Skip Dead Air** (`2.20x` default with **Lookahead Pre-Braking**), or **Hold Speed**.
- **Slow-Mo Recap & Caption Peek (`Alt+Shift+Left` & Player Pill Popover):** Missed a fast phrase? Hit `Alt+Shift+Left` (or click `↺ 5s` inside the player-bar popover) to rewind 5 seconds slowly, see the exact rewound spoken quote right on screen, and automatically resume adaptive pacing once playback catches back up (configurable 2-15s window & `0.50x-1.25x` speed in Options).
- **"Finish By..." Target-Time Pacing:** Click **Fit** inside the player popover or toolbar popup, pick a quick-pick chip (`15m`, `12m`), or enter a duration (`12m`, `12:30`) or clock time (`3:30pm`) to adaptively finish that video on time while still keeping music at `1.0x` and never overwriting your saved channel or global WPM.
- **Live Transcript Search & Jump:** Open **Search** in the player popover or popup to search spoken English phrases locally and click any timestamped match to jump straight to that moment.
- **Per-Channel, Category & Per-Site Controls + Rules Manager:** Set **Global**, customize **This Channel** / **This Site**, or turn Today Jr! **Off** for specific creators or domains; auto-pause or assign custom WPM by **YouTube Category** (e.g., Comedy, Film & Animation, Education); and search, edit, pause, or reset rules from the dedicated **Settings / Options** page.
- **Embedded YouTube Players (`youtube.com/embed/*` & `youtube-nocookie.com`):** Automatically paces embedded YouTube lectures and talks inside Notion, Coursera, Canvas, Reddit, and documentation pages without granting permission to the outer host page.
- **Options Page & Cross-Browser Backup:** Tune **Fallback Speed (No Captions)**, **Pace Responsiveness** (`Steady`, `Balanced`, `Snappy`), **Slow-Mo Recap**, opt-in **Smart Rewind on Resume** (`1.5s` rewind after `10s+` pause), opt-in **Speed Through Fillers**, and opt-in **Ease on Technical Density**, manage **YouTube Category Rules** and enabled websites, and **Export / Import JSON** backups between Chrome and Firefox.
- **Predicted Finish Time & Lifetime Stats:** Pre-simulates remaining video duration (`MM:SS left`, delta, and finish clock time) and persists Today / 7 Days / All-Time savings locally with zero watch history, plus an opt-in player timestamp readout.
- **Opt-In Generic HTML5 Video Players:** Click **Enable on `<site>`** in the popup on any non-YouTube site (Coursera, Udemy, Vimeo, Panopto, Loom, self-hosted HTML5 players) to pace captioned `<video>` elements via WebVTT (`.vtt`), SRT (`.srt`), TTML/DFXP, or native `textTracks` (`hidden` mode) using zero-warning `optional_host_permissions`, plus an off-by-default floating player pill toggle.
- **Dual Controls & Theme Sync:** Compact speed/WPM pill inside YouTube's player bar (`click` for frosted quick-controls menu, `wheel` for `+/-5 wpm`, `middle-click` On/Off), YouTube-native Dark & Light theme sync in the toolbar popup, remappable shortcuts via `commands` (`Alt+Shift+J`, `Alt+Shift+Up`, `Alt+Shift+Down`, `Alt+Shift+Left`), and a first-run welcome page.
- **Thoughtful Safeguards:** Automatically bypasses ads, YouTube `"Music"` videos, `[Music]` caption cues, and yields immediately when you use YouTube's hold-for-`2x` gesture or manual speed controls.

---

## Architecture Overview

- `src/core/` - Pure TypeScript domain logic (`transcript-parser.ts`, `subtitle-parser.ts`, `content-density.ts`, `wpm-sampler.ts`, `speed-controller.ts`, `duration-predictor.ts`, `target-time.ts`, `transcript-search.ts`, `channel-settings.ts`, `recap.ts`, `settings-backup.ts`, `ui-helpers.ts`, `types.ts`).
- `src/shared/` - Cross-browser WebExtension API adapter (`browser-api.ts`), per-site optional permission & dynamic script registry (`site-permissions.ts`), quota-safe `storage.sync` + `storage.local` manager (`settings-store.ts`), local stats (`stats-store.ts`), cross-world messaging (`cross-world-bridge.ts`), shared theme/control styles (`theme.css`, `controls.css`), and shared UI helpers (`dom-helpers.ts`, `live-tools-view.ts`, `log.ts`).
- `src/content/` - `PlaybackSession` coordinator (`playback-session.ts`, `session-runtime-router.ts`, `recap-controller.ts`, `stats-accumulator.ts`, `forecast-cache.ts`), YouTube watch + embed scripts (`main-world.ts`, `isolated-world.ts`, `player-pill*.ts`), and opt-in generic HTML5 scripts (`generic-main-world.ts`, `generic-isolated-world.ts`, `generic-captions.ts`, `generic-video.ts`).
- `src/background/service-worker.ts` - MV3 background worker / Firefox event page handling onboarding, schema migrations, permission lifecycle sync, `commands`, stats serialization, and toolbar badges.
- `src/popup/`, `src/options/`, & `src/welcome/` - Modular toolbar popup (`dom.ts`, `render.ts`, `live-tools.ts`, `popup.ts`), full-tab Settings/Rules/Backup page (`options.ts`), and first-run onboarding page.

---

## Development, Testing, & Packaging

Requires **Node.js >= 22.12** (see [`.nvmrc`](.nvmrc)):

```bash
npm install
npm run check          # ESLint + Prettier check + tsc + Vitest unit tests
npm run test:e2e       # Real unpacked MV3 extension E2E + axe-core WCAG 2.2 AA checks
npm run build:firefox  # Builds Firefox Desktop MV3 bundle into dist-firefox/
npm run lint:firefox   # Builds dist-firefox/ and runs Mozilla addons-linter
npm run package:all    # Outputs Chrome ZIP, Firefox ZIP, and AMO source ZIP
npm run store-assets   # Generates 1280x800 screenshots and promo tiles in store-assets/
```

### Load Locally

- **Chrome / Brave / Edge:** Run `npm run build`, open `chrome://extensions`, enable **Developer mode**, and **Load unpacked** -> `dist/`.
- **Firefox Desktop (140+):** Run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist-firefox/manifest.json`.

### Store Submission Guides

- Chrome Web Store & Edge Add-ons: [docs/publishing/chrome-web-store.md](docs/publishing/chrome-web-store.md)
- Mozilla Firefox Add-ons (AMO): [docs/publishing/firefox-amo.md](docs/publishing/firefox-amo.md)

---

## Privacy

Today Jr! runs **100% locally in your browser**. It collects zero personal data, watch history, or analytics, and makes zero requests to external servers. Read the full [Privacy Policy](PRIVACY.md).

## License

[MIT](LICENSE) © 2026 Trevor Ritchie
