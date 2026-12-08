# Mozilla Firefox Add-ons (AMO) Submission Guide

> Last Updated: 2026-12-06

## 1. Extension Identity & Target Platform

- **AMO Add-on ID:** `today-jr@trevritchie.github.io` (permanent; declared in `browser_specific_settings.gecko.id`)
- **Platform Support:** Firefox Desktop only (`strict_min_version: "140.0"`). Do not enable Android listing (`gecko_android` is intentionally omitted because Today Jr! integrates with YouTube Desktop player controls under `#movie_player .ytp-right-controls` rather than `m.youtube.com`).
- **Build Target:** `dist-firefox/` (packaged as `today-jr-v<version>-firefox.zip`)
- **Source Code Archive (for AMO reviewers):** `today-jr-v<version>-source.zip`

## 2. Listing Fields & Metadata

- **Name:** Today Jr! - YouTube WPM Speed Control
- **Summary (122 / 132 chars):**
  Auto-adjusts YouTube speed so every speaker plays at your ideal Words Per Minute. Speeds up slow talkers, skips dead air.
- **Categories:** Other / Appearance & Customization or Productivity (AMO: _Search & Appearance_ / _Other_ / _Tabs & Productivity_)
- **Tags:** `youtube`, `playback speed`, `wpm`, `words per minute`, `productivity`, `video`
- **Homepage:** `https://trevritchie.github.io/today-jr/`
- **Support Website:** `https://github.com/trevritchie/today-jr/issues`
- **Privacy Policy:** `https://trevritchie.github.io/today-jr/privacy.html`
- **License:** MIT

## 3. Data Collection Disclosure (`data_collection_permissions`)

Today Jr! declares in `manifest.json`:

```json
"browser_specific_settings": {
  "gecko": {
    "id": "today-jr@trevritchie.github.io",
    "strict_min_version": "140.0",
    "data_collection_permissions": {
      "required": ["none"]
    }
  }
}
```

- **Why `["none"]` applies:** Today Jr! runs 100% locally in Firefox. It collects zero telemetry, analytics, browsing history, or watch history, and makes zero network requests to developer-operated or third-party servers.
- **YouTube Watch & Embeds (`https://www.youtube.com/*`, `https://www.youtube-nocookie.com/*`):** Enables WPM pacing on both desktop watch pages and embedded YouTube iframes inside third-party websites without granting permission to outer pages.
- **`activeTab`, `scripting`, & `optional_host_permissions` (`https://*/*`, `http://*/*`):** Used solely to let the user opt in one website at a time from the popup or Options page to pace captioned HTML5 `<video>` players (`WebVTT`, `SRT`, `TTML`, `textTracks`) locally. Non-YouTube sites cannot be accessed unless explicitly approved by the user, and access can be revoked anytime via **Remove Site** or the Options page.
- User preferences (including global pace settings, Slow-Mo Recap window/speed, and YouTube Category Rules) live in `browser.storage.sync` (`todayJrSettings`), and per-channel / per-site rules (`todayJrChannelRules`) plus anonymous numeric time-saved aggregates (`todayJrStats`) live in `browser.storage.local`. Users can also export or import local `.json` settings backups from the Options page.
- Caption timing (`json3`, `.vtt`, `.srt`, `.ttml`) is read directly on the video's own origin and queried strictly in memory for adaptive WPM calculation, Recap Caption Peek, Target-Time Pacing, and Live Transcript Search.

## 4. Reviewer Build Instructions (from `today-jr-v<version>-source.zip`)

Today Jr! is written in TypeScript and compiled to unminified ES/IIFE bundles (`minify: false`) using `esbuild` so every output line in `dist-firefox/` remains readable to reviewers.

**Environment:**

- OS: Linux, macOS, or Windows
- Node.js: **v22.x** (`node >= 22.12`, see `.nvmrc`) + `npm`

**Exact Reproducible Build Steps:**

```bash
unzip today-jr-v<version>-source.zip -d today-jr-src
cd today-jr-src
npm ci
npm run build:firefox
```

**Expected Output:**

- Compiled Firefox MV3 bundle in `dist-firefox/` (matches `today-jr-v<version>-firefox.zip` contents).
- Optional validation with Mozilla's official linter: `npm run lint:firefox` (`0` errors).

## 5. Reviewer Testing Checklist

1. Load `dist-firefox/manifest.json` via `about:debugging#/runtime/this-firefox` -> **Load Temporary Add-on...** (or install the signed XPI).
2. Open a captioned English desktop video on `https://www.youtube.com/watch?v=...` and start playback.
3. Verify the compact Today Jr! speed pill appears inside `#movie_player .ytp-right-controls`, opens its popover on click, and adjusts playback rate smoothly toward `190 WPM`.
4. Open the toolbar popup, drag both thumbs on the **Speed Limits** dual slider (`0.50x` to `2.50x`), toggle **Long Pauses** modes, and click **Customize** (opens Firefox's native Manage Extension Shortcuts view via `browser.commands.openShortcutSettings()`).
5. Open a `"Music"` YouTube video or wait for an ad and confirm playback returns cleanly to `1.0x`.
