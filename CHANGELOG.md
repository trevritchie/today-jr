# Changelog

All notable changes to **Today Jr! - YouTube WPM Speed Control** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
