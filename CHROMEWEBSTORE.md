# Chrome Web Store Listing - Today Jr! - YouTube WPM Speed Control

> Last Updated: 2026-12-04

## Store Listing

**Extension Name**
Today Jr! - YouTube WPM Speed Control

**Short Description**
Automatically adjusts YouTube playback speed so every speaker plays at your preferred Words Per Minute (WPM).

**Detailed Description**
Today Jr! dynamically adjusts YouTube video playback speed to match your preferred Words Per Minute (WPM) listening pace.

Whether a lecturer speaks slowly or a podcast switches between fast and slow guests, Today Jr! keeps speech flowing at a comfortable, consistent tempo without constant manual speed changes.

Key features:
Set your target Words Per Minute (defaults to 190 WPM, the cognitive sweet spot for focus and learning retention) with quick presets, one-click reset, or a fine-grained slider
Configure minimum and maximum playback speed bounds (default 0.50x to 2.50x, adjustable down to 0.10x or up to 4.00x)
Choose how silent pauses longer than 3 seconds behave: return smoothly to 1.0x, hold speech speed, or skip dead air while slowing back down before the next spoken word
Automatically bypass music videos, musical interludes, and ads
Quickly toggle or adjust target WPM directly from the YouTube player bar or with keyboard shortcuts (Alt+J, Alt+Up, Alt+Down)
Exclude specific channels with one click whenever you prefer normal playback

How to use it:

1. Install Today Jr! in Brave or Chrome and open any YouTube watch video.
2. Click the TJ! badge in the YouTube player bar or the toolbar icon to set your preferred Target WPM.
3. Sit back as playback smoothly speeds up slow sections and respects natural pauses and music.

Privacy note:
Today Jr! works completely inside your browser on YouTube watch pages. It never tracks your browsing history or sends viewing activity to any external server.

**Category**
Productivity

**Single Purpose**
Adjusts YouTube video playback speed automatically to maintain a user-selected speaker Words Per Minute (WPM) pace.

**Primary Language**
English

---

## Graphics & Assets

| Asset                          | Dimensions          | Status         | Filename                                                 |
| ------------------------------ | ------------------- | -------------- | -------------------------------------------------------- |
| Store Icon [REQUIRED]          | 128×128 PNG         | ✅ Ready       | `dist/icons/icon-128.png`                                |
| Screenshot 1 [REQUIRED]        | 1280×800 or 640×400 | ⬜ Not created | Capture YouTube player bar with `TJ!` badge + open popup |
| Screenshot 2 [RECOMMENDED]     | 1280×800 or 640×400 | ⬜ Not created | Capture Silence Mode / Speed Bounds settings             |
| Small Promo Tile [RECOMMENDED] | 440×280             | ⬜ Not created | Optional promotional graphic                             |

---

## Permissions Justification

| Permission                  | Type             | Justification                                                                                                                                                                                                           |
| --------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                   | permissions      | Stores user preferences (target WPM, minimum and maximum speed limits, silence behavior, music bypass option, and user-ignored channel IDs) so settings persist across browser sessions and signed-in browser profiles. |
| `https://www.youtube.com/*` | host_permissions | Reads YouTube video caption timelines and adjusts the HTML5 video player's playback speed directly on YouTube watch pages, and displays the compact `TJ!` quick-control badge inside the player control bar.            |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect personal user data or browsing history?** No - Today Jr! does not collect, track, sell, or transmit viewing history, video titles, or personal data to any developer or third-party servers. User configuration settings (target WPM, speed bounds, silence mode, and ignored channel list) are persisted solely via the browser's built-in extension settings storage (`chrome.storage.sync`).

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy Summary (to host at a public URL before CWS submission)**

> **Privacy Policy for Today Jr!**
>
> Today Jr! does not collect, store on external servers, or transmit your browsing history, YouTube watch history, or personal information.
>
> All speech-rate calculations happen locally in your browser tab using the video's YouTube caption timeline. Your extension preferences (such as target Words Per Minute, speed bounds, silence mode, and excluded channels) are saved locally and synced only through your browser's built-in extension sync storage if enabled in your browser profile.
>
> Today Jr! uses no third-party analytics, advertising SDKs, or tracking cookies.

---

## Distribution

- **Visibility**: Public
- **Regions**: All regions

## Version History

| Version | Date       | Changes                                                                                                                                                                                               | Status |
| ------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1.0.0   | 2026-11-30 | Initial release: lookahead WPM controller, active-speech windowing, Natural/Hold/Boost silence modes, lookahead pre-braking, Brave Shields compatibility, Shadow-DOM player badge, and toolbar popup. | Draft  |
