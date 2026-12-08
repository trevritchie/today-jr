# Privacy Policy - Today Jr! - YouTube WPM Speed Control

**Effective Date:** December 7, 2026

Today Jr! - YouTube WPM Speed Control ("Today Jr!") is committed to protecting your privacy. The extension is built to run **100% locally inside your browser** with zero tracking and zero external servers.

## 1. Data We Do Not Collect

Today Jr! **does not** collect, log, store remotely, sell, or share:

- Personal or account information (name, email, Google/YouTube account ID)
- Browsing history or watch history
- Search queries, comments, or telemetry/analytics events
- Crash reports or usage metrics

## 2. Data Stored Locally in Your Browser

Today Jr! stores only your extension preferences:

- **Global settings** (enabled state, target WPM, min/max speed bounds, Long Pauses mode, Skip Speed, fallback speed when captions are absent, Pace Responsiveness, Smart Rewind on Resume, Speed Through Fillers, Ease on Technical Density, Slow-Mo Recap window/speed, YouTube category rules, music bypass, extension icon speed badge, optional player-bar time left readout, and optional floating generic-site pill) are saved using WebExtension `storage.sync` (`chrome.storage.sync` / `browser.storage.sync`). If browser sync is enabled in your Chrome, Firefox, Brave, or Edge profile, your browser vendor syncs those preferences across your signed-in devices.
- **Per-channel & per-site rules & time-saved totals** (`This Channel` / `This Site` custom settings, `Off` channels/sites, and aggregate daily/lifetime time-saved counters in `todayJrStats`) are saved locally on your device using `storage.local` (`chrome.storage.local` / `browser.storage.local`) with zero video titles, URLs, or watch history. You can also export or import a local `.json` settings backup from the Options page; backup files never leave your device unless you choose to transfer them yourself.

## 3. Website Content Access (YouTube + Embeds + Opt-In Sites Only)

- **YouTube (`https://www.youtube.com/*` & privacy-enhanced embeds `https://www.youtube-nocookie.com/*`):** Enabled by default to read the active video's caption timing (`json3` timedtext) and basic player metadata (video title, channel ID/name, category) solely inside your browser to compute speaker WPM and adjust `<video>.playbackRate` on watch pages and embedded YouTube players. Caption requests go directly from your browser to YouTube - never through any developer-operated or third-party server.
- **Other Websites (`optional_host_permissions`, Opt-In Only):** Today Jr! cannot read or run on non-YouTube pages unless you explicitly grant access (via **Enable on `<site>`** in the popup or in the Options page); `activeTab` inspects the current tab's hostname on demand and `scripting` registers and injects the local HTML5 caption parser only for origins you approve. Note that embedded YouTube iframes can run inside third-party pages without granting host access to the outer website. You can revoke site access anytime via **Remove Site**, **Remove Access** in Options, or in browser extension settings.

## 4. Chrome Web Store & Firefox AMO Compliance

The use of information received from Google APIs or browser storage adheres to the **Chrome Web Store User Data Policy** (including the **Limited Use** requirements) and **Mozilla Add-on Policies** (declaring `data_collection_permissions.required: ["none"]`). Today Jr! never transfers user data to third parties, never uses data for advertising or creditworthiness, and executes zero remotely hosted code.

## 5. Contact & Support

If you have questions about this policy or want to report a privacy concern, please open an issue on GitHub:
https://github.com/trevritchie/today-jr/issues
