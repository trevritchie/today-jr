# Changelog

All notable changes to **Today Jr! - YouTube WPM Speed Control** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-06

### Added

- **Predicted Adjusted Duration & Finish Time (`src/core/duration-predictor.ts`):** Simulates each video's caption timeline under active WPM, speed bounds, music `1.0x`, and Long Pauses settings using bounded O(1)-queried lookup tables to show live remaining watch time, projected delta, and finish clock time in the popup and player pill popover.
- **Opt-In Player Timestamp Readout (`showPlayerTimeLeft`):** Off-by-default setting that renders adjusted remaining time beside YouTube's native timestamp inside `.ytp-time-display` (hidden on narrow players, ads, and music).
- **Persistent Lifetime & Rolling Time-Saved Stats (`src/shared/stats-store.ts`):** Persists Today, 7 Days, and All-Time savings plus completed video counts in `chrome.storage.local` via a serialized background service worker queue, storing numeric `YYYY-MM-DD` buckets with zero video titles, URLs, or watch history, alongside a two-click inline Reset control.

## [1.0.1] - 2026-12-06

### Fixed

- Synchronized `settingsWriter` observed storage caches across popup and content-script contexts so repeated toggles and channel-rule resets always persist reliably.
- Ignored same-context `chrome.storage.onChanged` self-echoes during pending writes and serialized change notifications so rapid slider drags and wheel/shortcut nudges are never reverted mid-interaction.
- Separated `PlayerPill.unmount()` from `destroy()` and scoped `Escape`/outside-click document listeners to open popovers so YouTube SPA navigation never breaks dismissal or requires double-clicks.
- Wired `AbortController` teardown across all content-script DOM/window listeners and runtime message handlers so orphaned extension scripts never resurrect zombie pills after extension reload.
- Fixed dual-thumb Speed Limits slider z-index stacking when both thumbs meet at `2.00x`, avoided awaiting cloned timedtext streams on YouTube's `fetch()` path, cleared reused XHR URL tracking, and replied cleanly to malformed `WARM_CAPTIONS` requests.
- Reset playback speed to `1.0x` consistently when Today Jr! is turned Off during `manual_override`, guarded keyboard commands inside editable YouTube inputs, sent `sendResponse({ ok: true })` from `TJ_COMMAND`, and prevented `migrateIfNeeded()` from clobbering un-synced profiles on install.
- Remediated WCAG 2.2 AA color contrast ratios across both Dark and Light popup/welcome views and eliminated duplicate checkbox `<label>` associations.

### Changed

- Updated default `commands` shortcuts to non-colliding `Alt+Shift+J`, `Alt+Shift+Up`, and `Alt+Shift+Down`.
- Decomposed player pill and YouTube content-script modules under 1,000 lines, removed dead code, migrated `store-assets.mjs` to Playwright, targeted `chrome111` in builds, stopped mutating tracked `public/icons/` on build, and hardened CI/release workflows.

## [1.0.0] - 2026-12-05

### Added

- Adaptive Words-Per-Minute (WPM) playback controller with lookahead windowing (`[-3.0s, +6.0s]`) and slew-rate smoothing.
- Learning-research default of **190 WPM** with 4 presets (**155 Relaxed**, **190 Optimal**, **235 Brisk**, **270 Rapid**) and a one-click reset pill.
- Unified dual-thumb **Speed Limits** slider (`0.50x to 2.50x` default; full `0.10x to 4.00x` range).
- **Long Pauses** control (**Natural 1x**, **Skip Dead Air** with Lookahead Pre-Braking and configurable **Skip Speed**, and **Hold Speed**).
- Dark Reader-style **Channel Controls** (**Global**, **This Channel**, **Off**) backed by `chrome.storage.local` with LRU cap and automatic `v1 -> v2` migration.
- Compact YouTube player-bar badge (`click` for frosted popover, `wheel` for `±5 wpm`, `middle-click` On/Off) and YouTube-native Dark & Light theme sync.
- Remappable keyboard shortcuts via the Chrome `commands` API (`Alt+J`, `Alt+Up`, `Alt+Down`) and first-run onboarding welcome page.
- Automatic bypass for ads, `"Music"` videos / `[Music]` cues, and YouTube's hold-for-2x gesture.
