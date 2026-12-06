# Privacy Policy - Today Jr! - YouTube WPM Speed Control

**Effective Date:** December 6, 2026

Today Jr! - YouTube WPM Speed Control ("Today Jr!") is committed to protecting your privacy. The extension is built to run **100% locally inside your browser** with zero tracking and zero external servers.

## 1. Data We Do Not Collect

Today Jr! **does not** collect, log, store remotely, sell, or share:

- Personal or account information (name, email, Google/YouTube account ID)
- Browsing history or watch history
- Search queries, comments, or telemetry/analytics events
- Crash reports or usage metrics

## 2. Data Stored Locally in Your Browser

Today Jr! stores only your extension preferences:

- **Global settings** (enabled state, target WPM, min/max speed bounds, Long Pauses mode, Skip Speed, music bypass, extension icon speed badge, and optional player-bar time left readout) are saved using `chrome.storage.sync`. If browser sync is enabled in your Chrome/Brave/Edge profile, your browser vendor syncs those preferences across your signed-in devices.
- **Per-channel rules & time-saved totals** (`This Channel` custom settings, `Off` channels, and aggregate daily/lifetime time-saved counters in `todayJrStats`) are saved locally on your device using `chrome.storage.local` with zero video titles, URLs, or watch history.

## 3. Website Content Access (YouTube Only)

When you open a page on `https://www.youtube.com/*`:

- Today Jr! reads the video's caption timing (`json3` timedtext) and basic player metadata (video title, channel ID/name, category) **solely inside your browser** to compute speaker Words Per Minute (WPM) and adjust `<video>.playbackRate`.
- Caption requests are made directly from your browser to YouTube (`youtube.com`) - never through any developer-operated or third-party server.

## 4. Chrome Web Store Limited Use Compliance

The use of information received from Google APIs or browser storage adheres to the **Chrome Web Store User Data Policy**, including the **Limited Use** requirements. Today Jr! never transfers user data to third parties, never uses data for advertising or creditworthiness, and executes zero remotely hosted code.

## 5. Contact & Support

If you have questions about this policy or want to report a privacy concern, please open an issue on GitHub:
https://github.com/trevritchie/today-jr/issues
