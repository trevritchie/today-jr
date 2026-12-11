# Changelog

All notable changes to **Today Jr! - YouTube WPM Speed Control** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-07

### Added

- **Desktop Firefox (140+) Support (`dist-firefox/`):** Added dual-target MV3 build (`--target=chrome` / `--target=firefox`), emitting Firefox event-page `background.scripts` and AMO-required `browser_specific_settings.gecko` metadata (`id: "today-jr@trevritchie.github.io"`, `strict_min_version: "140.0"`, `data_collection_permissions: { required: ["none"] }`).
- **Cross-Browser WebExtension Adapter (`src/shared/browser-api.ts`):** Dynamically prefers `browser.*` (native Promises in Firefox MV3) over `chrome.*` across storage, messaging, commands, tabs, badges, and onboarding, and dispatches shortcut customization via Firefox's `browser.commands.openShortcutSettings()` with Chromium fallback.
- **Cross-Browser Range & Dual-Thumb Sliders (`src/shared/controls.css`, `src/shared/theme.css`, `src/content/player-pill-styles.ts`):** Extracted shared theme tokens and accessible controls below 1,000 lines and added dedicated `::-moz-range-track`, `::-moz-range-thumb` (with `pointer-events: auto` on `.dual-input`), and `::-moz-focus-outer` rules for Target Pace, Speed Limits, Skip Speed, and Player Pill sliders.
- **Revoked Host-Permission Recovery Banner:** Detects manually revoked `https://www.youtube.com/*` host access in the popup and offers a one-click gesture-bound **Grant Access** prompt.
- **AMO Validation & Source Packaging (`addons-linter`, `scripts/package-source.mjs`):** Added `npm run lint:firefox`, `npm run package:firefox`, `npm run package:source`, `npm run package:all`, and updated CI/Release workflows plus [docs/publishing/firefox-amo.md](docs/publishing/firefox-amo.md) for reviewer builds.
- **Opt-In Generic HTML5 `<video>` Support (`subtitle-parser.ts`, `site-permissions.ts`, `generic-*.ts`):** Added zero-warning per-site opt-in via `activeTab`, `scripting`, and `optional_host_permissions` so users can enable WPM pacing on any captioned HTML5 video site (`WebVTT` with word-level karaoke tags, `SRT`, `TTML/DFXP`, native `textTracks` in `hidden` mode, and chunked `fetch`/XHR subtitle capture), alongside per-site rules (`Global` | `This Site` | `Off`), one-click **Remove Site**, and an off-by-default **Show Floating Badge on Other Sites** toggle (`showGenericFloatingBadge`).
- **Embedded YouTube Players (`youtube.com/embed/*` & `youtube-nocookie.com/embed/*`):** Added `all_frames: true` YouTube player injection with lazy activation on play, cross-origin `youtube-nocookie.com` caption fallback, responsive popover bounds inside compact embed frames, livestream pacing protection (`bypass === 'live'`), and automatic popup telemetry handoff when viewing an embedded YouTube player on a non-YouTube host page.
- **Dedicated Options Page & JSON Backup (`src/options/`, `src/core/settings-backup.ts`):** Added a full-tab Settings page linked from the popup and welcome footers with **Fallback Speed (No Captions)**, **Pace Responsiveness** (`Steady`, `Balanced`, `Snappy`), opt-in **Smart Rewind on Resume** (`1.5s` rewind after `10s+` pause), opt-in **Speed Through Fillers** & **Ease on Technical Density** (`src/core/content-density.ts`), **Slow-Mo Recap** settings, searchable/filterable **Channel & Site Rules** editor, **YouTube Category Rules**, **Enabled Websites** manager, validated **Export / Import Settings (.json)** across Chrome and Firefox, and two-click **Reset All Settings**.
- **Slow-Mo Recap Hotkey & Caption Peek (`Alt+Shift+Left`, `src/core/recap.ts`, `src/core/transcript-search.ts`, player pill popover):** Rewinds the last 5 seconds (configurable `2-15s`) at slow speed (`1.0x` default or 85% step-down on already-slowed speakers), displays the exact rewound spoken quote in the recap toast/popover/popup, supports stacked double-taps, cancels cleanly on manual seeks, and automatically resumes adaptive pacing once playback passes the trigger point.
- **"Finish By..." Target-Time Pacing (`src/core/target-time.ts`, player popover, & popup):** Lets users pick suggested quick-pick chips or enter a duration (`12m`, `12:30`) or clock finish time (`3:30pm`) to adaptively solve a per-video target WPM via binary search over `duration-predictor.ts` without modifying saved Global, Channel, or Category WPM.
- **Live Transcript Search & Jump (`src/core/transcript-search.ts`):** Indexes active transcripts locally in memory across YouTube watch pages, embeds, and opted-in HTML5 videos so users can search spoken English words or phrases live and click any timestamped match to jump directly to that moment.
- **YouTube Category Auto-Rules (`YOUTUBE_CATEGORIES`, `src/core/channel-settings.ts`):** Auto-pauses at `1.0x` or applies a custom WPM by YouTube video category (`Comedy`, `Entertainment`, `Education`, etc.) with precedence **Channel Rule > Category Rule > Global Settings**, preserving **Play Music at 1.0x** for music content.

### Security

- Validated `https://www.youtube.com/*` and `https://www.youtube-nocookie.com/*` origins for timedtext requests, stripped URL credentials/port wildcards in `origin-patterns.ts`, and blocked revoking required YouTube host permissions.
- Enforced strict same-origin `postMessage` and payload validation in `src/shared/cross-world-bridge.ts`, bound native `fetch.call(window, ...)` safely in strict mode, and gated `TJ_COMMAND` execution in embedded frames.
- Serialized dynamic script registration in `service-worker.ts`, verified extension-page senders on privileged runtime messages, enforced pre-read 1 MB JSON backup size limits, and cleared cross-video captured subtitles on navigation.

### Fixed

- Unified live tools (`live-tools-view.ts`), DOM helpers (`dom-helpers.ts`), session collaborators (`recap-controller.ts`, `stats-accumulator.ts`, `forecast-cache.ts`, `session-runtime-router.ts`), and shared stylesheets (`theme.css`, `controls.css`).
- Fixed ALL CAPS density denominators, Unicode transcript search tokens, bounded Fit-to-Time simulation lookahead, surrogate-safe XML entity decoding, `Slow-Mo Recap` music precedence, and popup category polling re-renders.
- Remediated duplicate checkbox `<label>` associations in `options.html`, improved player pill shadow-DOM `.tj-wpm` WCAG 2.2 AA contrast, and tightened GitHub Pages contrast tokens in `docs/styles.css`.
- Refined adaptive pacing and defaults across 32 benchmark archetypes: smoothed triangular WPM sampling (`minEdge: 0.50`, `0.45s` intra-run pause cap), scaled rate-aware hysteresis with reversal damping, aligned `0.25s` forecast buckets, bypassed deadband on exact speed limits and non-speech setpoints, guarded `[Music]` cues during silence boost, and set audio-safe `0.85x-2.25x` default speed limits.
- Polished player-bar & toolbar UX: mounted inline time-left inside YouTube's timestamp pill, compacted the player popover with a live **Speed Limits** dual slider and hover-aware autohide keep-alive, renamed the `190 WPM` preset to **Study**, and enabled a 1-decimal charcoal toolbar icon badge with `0.1x` hysteresis by default.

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
