# Chrome Web Store & Microsoft Edge Add-ons Submission Guide

> Last Updated: 2026-12-06

## 1. Store Listing Fields

**Extension Name**
Today Jr! - YouTube WPM Speed Control

**Short Description (Summary - 122 / 132 chars)**
Auto-adjusts YouTube speed so every speaker plays at your ideal Words Per Minute. Speeds up slow talkers, skips dead air.

**Detailed Description**
Today Jr! acts like cruise control for YouTube playback speed - automatically adjusting video speed so every speaker talks at your chosen Words Per Minute (WPM).

Whether a lecturer speaks slowly or a podcast switches between slow and rapid guests, Today Jr! keeps speech flowing at a comfortable, consistent tempo without constant trips to the gear menu.

Key features:

- Adaptive Words-Per-Minute pacing: speeds up slow talkers and gently slows rapid speakers so every voice lands at your target pace
- Predicted Adjusted Duration & Finish Time: simulates remaining video time and exact finish clock time live as you tune WPM or Long Pauses
- Local Time-Saved Stats: tracks Today, 7 Days, and All-Time hours saved privately on your device with zero watch history
- Research-backed 190 WPM default: keeps focus locked without cognitive overload, with a one-click reset pill whenever you experiment
- 4 science-backed presets: 155 (Relaxed), 190 (Optimal), 235 (Brisk), and 270 (Rapid), plus fine +/-5 and +/-10 WPM controls
- Unified Speed Limits slider: defaults to 0.50x to 2.50x and adjusts anywhere from 0.10x to 4.00x
- Long Pauses handling: leave silences over 3 seconds at Natural 1x, Skip Dead Air with Lookahead Pre-Braking (configurable Skip Speed), or Hold Speed
- Per-channel Channel Controls: set Global pace, customize This Channel, or turn Today Jr! Off for specific creators
- Compact YouTube player-bar pill: click for quick controls, scroll wheel for +/-5 wpm, or middle-click to toggle On/Off (even in fullscreen)
- Respects Music & Ads: plays music videos and musical interludes at 1.0x, ignores ads, and yields to YouTube's hold-for-2x gesture and manual speed overrides
- Matches YouTube Dark & Light mode automatically and supports customizable browser keyboard shortcuts (Alt+Shift+J, Alt+Shift+Up, Alt+Shift+Down)

How to use it:

1. Install Today Jr! in Chrome, Brave, or Edge and open any spoken YouTube video.
2. Look for the compact speed & WPM badge in the bottom-right YouTube player bar (or click the Today Jr! toolbar icon).
3. Pick your preferred Target Pace and Long Pauses mode - Today Jr! handles the rest automatically.

Privacy note:
Today Jr! works 100% locally inside your browser. It collects no personal data, tracks no watch history, and sends zero data to external servers.

**Category**
Productivity

**Language**
English

**Official URLs**

- Homepage URL: `https://trevritchie.github.io/today-jr/`
- Privacy Policy URL: `https://trevritchie.github.io/today-jr/privacy.html`
- Support URL: `https://github.com/trevritchie/today-jr/issues`

---

## 2. Graphical Assets Checklist (`store-assets/`)

Run `npm run store-assets` to regenerate all PNGs from the live build and verify exact pixel dimensions:

| Asset                    | Dimensions | File                                             |
| ------------------------ | ---------- | ------------------------------------------------ |
| Store Icon               | 128x128    | `public/icons/icon-128.png`                      |
| Screenshot 1 [REQUIRED]  | 1280x800   | `store-assets/screenshot-1-player.png`           |
| Screenshot 2             | 1280x800   | `store-assets/screenshot-2-popup-dark.png`       |
| Screenshot 3             | 1280x800   | `store-assets/screenshot-3-popup-light.png`      |
| Screenshot 4             | 1280x800   | `store-assets/screenshot-4-channel-controls.png` |
| Screenshot 5             | 1280x800   | `store-assets/screenshot-5-long-pauses.png`      |
| Small Promotional Tile   | 440x280    | `store-assets/promo-small-440x280.png`           |
| Marquee Promotional Tile | 1400x560   | `store-assets/promo-marquee-1400x560.png`        |

---

## 3. Chrome Web Store Privacy Tab Copy-Paste

**Single Purpose Description**
Automatically adjusts YouTube playback speed to keep speech at the user's chosen words-per-minute pace.

**Permission Justifications**

| Permission / Field          | Type            | Justification                                                                                                                                                                                                                 |
| --------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                   | Permission      | Saves the user's global pace preferences in `chrome.storage.sync` and per-channel rules in `chrome.storage.local` so settings persist across browser restarts.                                                                |
| `https://www.youtube.com/*` | Host permission | Reads YouTube video caption timelines and player metadata inside the browser on YouTube watch pages to calculate Words Per Minute, adjusts `<video>.playbackRate`, and renders the compact speed/WPM badge in the player bar. |

**Remote Code**

- Does your extension use remote code? **No, I am not using remote code.** (All TypeScript bundles are compiled locally into `dist/` via esbuild.)

**Data Usage Disclosures**

- Check **Website content** _(Reason: Today Jr! reads YouTube caption text/timing and channel metadata locally in the browser to compute WPM and display active channel state; it is never transmitted to any developer or third-party server)._
- Leave all other categories unchecked (no PII, health, financial, authentication, communications, location, web history, or user activity collection).
- Check all three **Limited Use Certifications**:
  1. I do not sell or transfer user data to third parties, outside of the approved use cases.
  2. I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  3. I do not use or transfer user data to determine creditworthiness or for lending purposes.

---

## 4. Microsoft Edge Add-ons Submission Notes

Microsoft Edge Add-ons accepts the exact same MV3 package (`today-jr-v1.1.0.zip`) and the same `1280x800` screenshots / `440x280` & `1400x560` promotional tiles:

1. Sign in to **Microsoft Partner Center** -> **Edge Add-ons** -> **New extension**.
2. Upload `today-jr-v1.1.0.zip`.
3. Reuse the Name, Short Description, Detailed Description, Category (**Productivity**), Homepage URL, Privacy Policy URL, and Support URL above.
4. In **Notes for certification**, note: _"All caption parsing and playback speed calculations run 100% locally on `https://www.youtube.com/*` watch pages with zero external servers or telemetry."_
