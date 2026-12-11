export const PILL_STYLES = `
  :host {
    --tj-accent: #ff0033;
    --tj-accent-fill: #cc0029;
    --tj-accent-soft: rgba(255, 0, 51, 0.16);
    --tj-accent-border: rgba(255, 0, 51, 0.45);
    --tj-accent-text: #ff708a;
    --tj-text-primary: #f1f1f1;
    --tj-text-secondary: #aaaaaa;
    --tj-text-muted: #949494;
    --tj-border: rgba(255, 255, 255, 0.14);
    --tj-boost: #f5a623;
    --tj-manual: #3ea6ff;
    display: inline-flex;
    align-items: center;
    height: 100%;
    position: relative;
    margin-right: 8px;
    font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
    line-height: 1.25;
    user-select: none;
    z-index: 200;
    -webkit-font-smoothing: antialiased;
  }

  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }

  :host([data-floating='true']) {
    opacity: 0.45;
    transition: opacity 150ms ease;
  }

  :host([data-floating='true']:hover),
  :host([data-floating='true']:focus-within),
  :host([data-floating='true'][data-open='true']) {
    opacity: 1;
  }

  :host([data-floating='true']) .tj-popover {
    bottom: calc(100% + 10px);
  }

  :host([data-floating='true'][data-pop-below='true']) .tj-popover {
    bottom: auto;
    top: calc(100% + 10px);
    transform-origin: top right;
  }

  .tj-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: 100%;
  }

  /* Compact Single-Pill Player Badge: Playback Speed & Target WPM Only */
  .tj-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 9px;
    border-radius: 999px;
    border: 1px solid var(--tj-border);
    background: rgba(18, 18, 18, 0.88);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: var(--tj-text-primary);
    font-family: inherit;
    font-size: 11.5px;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    transition: border-color 140ms ease, background-color 140ms ease, opacity 140ms ease;
  }

  .tj-pill:hover {
    background: rgba(33, 33, 33, 0.90);
    border-color: rgba(255, 0, 51, 0.65);
  }

  .tj-pill:focus-visible,
  .tj-btn:focus-visible,
  .tj-seg-btn:focus-visible,
  .tj-preset-btn:focus-visible,
  .tj-reset-btn:focus-visible,
  .tj-power-bar:focus-visible {
    outline: 2px solid var(--tj-accent);
    outline-offset: 2px;
  }

  .tj-rate {
    color: #ffffff;
    font-weight: 700;
  }

  .tj-sep {
    color: var(--tj-text-muted);
  }

  .tj-wpm {
    color: #d0d0d0;
    font-weight: 500;
  }

  .tj-pill[data-state="boost"] .tj-rate {
    color: var(--tj-boost);
  }

  .tj-pill[data-state="manual"] .tj-rate {
    color: var(--tj-manual);
  }

  .tj-pill[data-state="inactive"] {
    opacity: 0.5;
  }

  .tj-pill[data-state="inactive"] .tj-rate {
    color: var(--tj-text-secondary);
  }

  .tj-compact .tj-wpm,
  .tj-compact .tj-sep {
    display: none;
  }

  /* Scroll / Recap Peek Toast */
  .tj-toast {
    position: absolute;
    bottom: calc(100% + 20px);
    left: 50%;
    transform: translateX(-50%) translateY(4px);
    z-index: 205;
    padding: 5px 10px;
    border-radius: 8px;
    background: rgba(24, 24, 24, 0.94);
    border: 1px solid rgba(255, 0, 51, 0.50);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
    color: #f1f1f1;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transition: opacity 140ms ease, transform 140ms ease;
    font-variant-numeric: tabular-nums;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tj-toast[data-recap="true"] {
    white-space: normal;
    width: max-content;
    max-width: min(268px, calc(100vw - 32px));
    padding: 7px 10px;
    text-align: left;
  }

  .tj-toast-quote {
    font-size: 10.5px;
    font-weight: 400;
    font-style: italic;
    line-height: 1.35;
    color: #e4e4e4;
  }

  .tj-toast[data-visible="true"] {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }

  /* Streamlined Bottom-Up Frosted Popover */
  .tj-popover {
    position: absolute;
    bottom: calc(100% + 24px);
    right: 0;
    z-index: 210;
    width: 292px;
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 68px);
    overflow-y: auto;
    padding: 8px 10px;
    border-radius: 12px;
    background: rgba(24, 24, 24, 0.93);
    backdrop-filter: blur(20px) saturate(140%);
    -webkit-backdrop-filter: blur(20px) saturate(140%);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);
    color: #f1f1f1;
    font-size: 12px;
    line-height: 1.25;
    display: none;
    flex-direction: column;
    gap: 6px;
    transform-origin: bottom right;
    font-variant-numeric: tabular-nums;
  }

  .tj-popover::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    height: 26px;
    background: transparent;
  }

  .tj-popover[data-open="true"] {
    display: flex;
    animation: tjPopoverIn 140ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  @keyframes tjPopoverIn {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .tj-pop-forecast {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
    padding-bottom: 5px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 11px;
    line-height: 1.25;
    color: var(--tj-text-secondary);
  }

  .tj-pop-forecast-left {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    white-space: nowrap;
  }

  .tj-pop-rem {
    color: var(--tj-text-primary);
    font-weight: 700;
  }

  .tj-pop-diff {
    color: var(--tj-accent-text);
    font-weight: 600;
  }

  .tj-pop-forecast-right {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .tj-pop-ends {
    color: var(--tj-text-secondary);
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tj-recap-peek {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(62, 166, 255, 0.14);
    border: 1px solid rgba(62, 166, 255, 0.36);
  }

  .tj-recap-peek-lbl {
    font-size: 10px;
    font-weight: 700;
    color: #70bfff;
  }

  .tj-recap-peek-quote {
    font-size: 11px;
    font-style: italic;
    line-height: 1.35;
    color: #f1f1f1;
  }

  .tj-mini-btn,
  .tj-fit-active-chip {
    padding: 2px 7px;
    border-radius: 999px;
    font-family: inherit;
    font-size: 10px;
    font-weight: 600;
    line-height: 1.35;
    cursor: pointer;
    white-space: nowrap;
  }

  .tj-mini-btn {
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.08);
    color: #f1f1f1;
  }

  .tj-mini-btn:hover,
  .tj-mini-btn[aria-expanded="true"] {
    background: rgba(255, 255, 255, 0.16);
    border-color: rgba(255, 255, 255, 0.28);
  }

  .tj-fit-active-chip {
    border: 1px solid rgba(255, 0, 51, 0.45);
    background: rgba(255, 0, 51, 0.20);
    color: #ff8a9e;
  }

  .tj-fit-active-chip:hover {
    background: rgba(255, 0, 51, 0.30);
    color: #ffffff;
  }

  .tj-subpanel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 7px 8px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.09);
  }

  .tj-fit-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .tj-chip-btn {
    padding: 3px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.07);
    color: #f1f1f1;
    font-family: inherit;
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .tj-chip-btn:hover {
    background: rgba(255, 0, 51, 0.22);
    border-color: rgba(255, 0, 51, 0.50);
  }

  .tj-fit-form,
  .tj-search-head {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .tj-text-input {
    flex: 1 1 auto;
    min-width: 0;
    padding: 4px 7px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: rgba(15, 15, 15, 0.90);
    color: #f1f1f1;
    font-family: inherit;
    font-size: 11px;
  }

  .tj-text-input:focus-visible,
  .tj-mini-btn:focus-visible,
  .tj-fit-active-chip:focus-visible,
  .tj-chip-btn:focus-visible,
  .tj-apply-btn:focus-visible,
  .tj-search-hit:focus-visible {
    outline: 2px solid #ff0033;
    outline-offset: 2px;
  }

  .tj-apply-btn {
    padding: 4px 9px;
    border-radius: 6px;
    border: 1px solid #cc0029;
    background: #cc0029;
    color: #ffffff;
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }

  .tj-apply-btn:hover {
    background: #a80022;
  }

  .tj-panel-note {
    margin: 0;
    font-size: 10.5px;
    line-height: 1.3;
    color: #c2c2c2;
  }

  .tj-panel-note[data-tone="error"] {
    color: #ff8a9e;
  }

  .tj-search-count {
    font-size: 10px;
    font-weight: 600;
    color: #aaaaaa;
    flex-shrink: 0;
  }

  .tj-search-results {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 148px;
    overflow-y: auto;
  }

  .tj-search-hit {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 5px 6px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.04);
    color: #e4e4e4;
    font-family: inherit;
    font-size: 11px;
    line-height: 1.35;
    text-align: left;
    cursor: pointer;
  }

  .tj-search-hit:hover {
    background: rgba(255, 255, 255, 0.11);
    border-color: rgba(255, 255, 255, 0.16);
  }

  .tj-hit-time {
    color: #ff8a9e;
    font-weight: 700;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .tj-hit-text {
    min-width: 0;
    word-break: break-word;
  }

  .tj-hit-mark {
    background: rgba(255, 0, 51, 0.28);
    color: #ffffff;
    padding: 0 2px;
    border-radius: 3px;
  }

  .tj-search-empty {
    font-size: 10.5px;
    color: #aaaaaa;
    padding: 4px 2px;
  }

  .tj-controls-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: opacity 140ms ease;
  }

  .tj-controls-body[data-dimmed="true"] {
    opacity: 0.45;
  }

  .tj-pop-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tj-pop-section-divider {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    padding-top: 6px;
  }

  .tj-pop-section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 15px;
  }

  .tj-pop-section-title {
    font-size: 11px;
    font-weight: 600;
    color: #aaaaaa;
    letter-spacing: 0.01em;
  }

  /* Silence Segmented Control */
  .tj-seg {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
    padding: 3px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .tj-seg-btn {
    padding: 5px 3px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: #aaaaaa;
    font-family: inherit;
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
    text-align: center;
    white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .tj-seg-btn:hover {
    color: var(--tj-text-primary);
  }

  .tj-seg-btn[aria-pressed="true"] {
    background: var(--tj-accent-fill);
    color: #ffffff;
  }

  /* 4-Column Presets */
  .tj-presets {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 5px;
  }

  .tj-preset-btn {
    padding: 5px 3px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.06);
    color: var(--tj-text-secondary);
    font-family: inherit;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .tj-preset-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: var(--tj-text-primary);
  }

  .tj-preset-btn[aria-pressed="true"] {
    background: var(--tj-accent-soft);
    border-color: var(--tj-accent);
    color: var(--tj-text-primary);
  }

  .tj-preset-num {
    font-size: 11px;
    font-weight: 700;
    color: inherit;
  }

  .tj-preset-tag {
    font-size: 9.5px;
    font-weight: 500;
    color: #909090;
  }

  .tj-preset-btn[aria-pressed="true"] .tj-preset-tag {
    color: #ff8a9e;
  }

  /* Slider */
  .tj-pop-slider-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .tj-optimal-tick {
    position: absolute;
    top: 15px;
    left: calc(7px + (100% - 14px) * 0.3462);
    width: 2px;
    height: 4px;
    border-radius: 1px;
    background: rgba(255, 255, 255, 0.32);
    transform: translateX(-50%);
    pointer-events: none;
  }

  .tj-range {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 24px;
    background: transparent;
    cursor: pointer;
    display: block;
    margin: 0;
  }

  .tj-range::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 999px;
    background: linear-gradient(
      to right,
      #ff0033 0%,
      #ff1a5e calc(7px + (100% - 14px) * var(--fill-frac, 0.3462)),
      #3f3f3f calc(7px + (100% - 14px) * var(--fill-frac, 0.3462)),
      #3f3f3f 100%
    );
  }

  .tj-range::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid #ff0033;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  }

  .tj-range:focus-visible {
    outline: none;
  }

  .tj-range:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px rgba(255, 0, 51, 0.28), 0 1px 4px rgba(0, 0, 0, 0.5);
  }

  .tj-range::-moz-range-track {
    height: 4px;
    border: none;
    border-radius: 999px;
    background: linear-gradient(
      to right,
      #ff0033 0%,
      #ff1a5e calc(7px + (100% - 14px) * var(--fill-frac, 0.3462)),
      #3f3f3f calc(7px + (100% - 14px) * var(--fill-frac, 0.3462)),
      #3f3f3f 100%
    );
  }

  .tj-range::-moz-range-thumb {
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid #ff0033;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
  }

  .tj-range:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 3px rgba(255, 0, 51, 0.28), 0 1px 4px rgba(0, 0, 0, 0.5);
  }

  .tj-range::-moz-focus-outer {
    border: 0;
  }

  /* Fine Stepper & Utility Buttons */
  .tj-pace-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 24px;
  }

  .tj-pace-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .tj-recap-btn,
  .tj-search-toggle-btn {
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tj-search-toggle-btn[aria-expanded="true"] {
    background: rgba(255, 0, 51, 0.18);
    border-color: #ff0033;
    color: #ffffff;
  }

  .tj-reset-btn {
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 0, 51, 0.38);
    background: rgba(255, 0, 51, 0.16);
    color: #ff708a;
    font-family: inherit;
    font-size: 10px;
    font-weight: 600;
    line-height: 1.35;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
  }

  .tj-reset-btn:hover {
    background: rgba(255, 0, 51, 0.26);
    border-color: #ff0033;
    color: #ffffff;
  }

  .tj-stepper {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .tj-btn {
    padding: 3px 7px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.07);
    color: #f1f1f1;
    font-family: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease;
  }

  .tj-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.22);
  }

  .tj-pop-wpm {
    font-size: 12px;
    font-weight: 700;
    color: #f1f1f1;
    min-width: 54px;
    text-align: center;
  }

  .tj-pop-limits-readout {
    font-size: 11px;
    font-weight: 700;
    color: var(--tj-text-primary);
    font-variant-numeric: tabular-nums;
  }

  .tj-dual-range {
    position: relative;
    height: 24px;
    display: flex;
    align-items: center;
  }

  .tj-dual-track {
    position: relative;
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: #3f3f3f;
  }

  .tj-dual-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 999px;
    background: var(--tj-accent);
  }

  .tj-dual-input {
    -webkit-appearance: none;
    appearance: none;
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 24px;
    margin: 0;
    background: transparent;
    pointer-events: none;
  }

  .tj-dual-input::-webkit-slider-runnable-track {
    height: 4px;
    background: transparent;
  }

  .tj-dual-input::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    pointer-events: auto;
    width: 13px;
    height: 13px;
    margin-top: -4.5px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid var(--tj-accent);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
    cursor: grab;
  }

  .tj-dual-input::-moz-range-track {
    height: 4px;
    background: transparent;
    border: none;
  }

  .tj-dual-input::-moz-range-thumb {
    box-sizing: border-box;
    pointer-events: auto;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid var(--tj-accent);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
    cursor: grab;
  }

  .tj-dual-input:focus-visible {
    outline: none;
  }

  .tj-dual-input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px rgba(255, 0, 51, 0.28), 0 1px 4px rgba(0, 0, 0, 0.5);
  }

  /* Bottom Power Bar - Closest to Cursor Above Badge */
  .tj-power-footer {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    padding-top: 5px;
  }

  .tj-power-bar {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 4px;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: #f1f1f1;
    font-family: inherit;
    line-height: 1.25;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .tj-power-bar:hover {
    background: rgba(255, 255, 255, 0.06);
  }

  .tj-power-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--tj-text-primary);
  }

  .tj-power-status {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .tj-power-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--tj-text-secondary);
  }

  .tj-switch-track {
    position: relative;
    width: 32px;
    height: 18px;
    border-radius: 999px;
    border: 1px solid var(--tj-border);
    background: #3f3f3f;
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .tj-switch-track::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #ffffff;
    transition: transform 140ms ease;
  }

  .tj-power-bar[aria-checked="true"] .tj-switch-track {
    background: var(--tj-accent);
    border-color: var(--tj-accent);
  }

  .tj-power-bar[aria-checked="true"] .tj-switch-track::after {
    transform: translateX(14px);
  }

  [hidden] {
    display: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation: none !important;
      transition: none !important;
    }
  }
`;
