# Today Jr! - YouTube WPM Speed Control

**Today Jr!** is a Manifest V3 browser extension for **Brave** and **Chrome** that dynamically controls YouTube playback speed to keep speakers moving at your preferred **Words Per Minute (WPM)**.

## Key Features

- **Research-Backed Default (`190 WPM`):** Defaults to **190 WPM** - calibrated around cognitive & instructional speed-listening research to curb mind-wandering without overloading working-memory retention - with a one-click **Study sweet spot** reset button whenever you explore other speeds.
- **Lookahead WPM Pacing:** Pre-fetches YouTube's timestamped captions (`json3`) and samples an asymmetric `9s` sliding window (`3s` lookback + `6s` lookahead) so playback adapts smoothly as speakers trade turns.
- **Brave Shields Compatible:** Uses YouTube's caption timeline instead of `AudioContext` DSP, so it works cleanly even with strict Brave Shields anti-fingerprinting enabled.
- **Smart Pause & Silence Handling:**
  - Micro-pauses (`< 1.5s`) are ignored to keep natural conversational cadence.
  - Short transitions (`1.5s – 3.0s`) hold current speech speed to prevent music tempo warble.
  - Sustained silences (`≥ 3.0s`) follow your chosen **Silence Mode**:
    - **Natural (`1.0×`)** (default)
    - **Hold Speed**
    - **Skip Dead Air (`2.2×`)** with **Lookahead Pre-Braking** so playback slows back down *before* the next spoken syllable arrives.
- **Thoughtful Safeguards:** Automatically bypasses ads, YouTube `"Music"` videos, `[Music]` caption cues, and yields immediately when you use YouTube's native hold-for-`2×` gesture or manual speed menu.
- **Dual Controls:** Native-feeling `TJ!` control pill inside YouTube's player bar (click to toggle, scroll wheel for `±5 WPM`, right-click for quick menu) plus a clean toolbar popup and keyboard shortcuts (`Alt+J` toggle, `Alt+↑/↓` `±10 WPM`).

## Development & Building

```bash
npm install
npm test
npm run build
```

This outputs the production Manifest V3 extension into `dist/`.

To create a clean Chrome Web Store submission ZIP (strictly from `dist/`):

```bash
npm run package
```

## Installing Unpacked in Brave Browser

1. Run `npm run build` in this repository.
2. Open Brave and navigate to `brave://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `dist/` directory (`/home/tbird/Projects/today-jr/dist`).
5. Open any spoken video on `https://www.youtube.com/watch?v=...` (even with **Brave Shields UP**) to see the `TJ!` pill in the YouTube control bar and live telemetry in the extension popup.
