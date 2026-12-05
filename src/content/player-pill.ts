import {
  ControllerStatus,
  OPTIMAL_LEARNING_WPM,
  SilenceMode,
  TodayJrSettings,
} from '../core/types';
import { isOptimalLearningWpm, PACE_PRESETS, sliderFillPercent } from '../core/ui-helpers';

export interface PillState {
  enabled: boolean;
  status: ControllerStatus;
  targetWpm: number;
  speakerWpm: number | null;
  appliedRate: number;
  channelId: string;
  channelName: string;
  isChannelIgnored: boolean;
  silenceMode: SilenceMode;
}

export interface PillCallbacks {
  onToggleEnabled: () => void;
  onAdjustWpm: (deltaWpm: number) => void;
  onSetTargetWpm: (targetWpm: number) => void;
  onSelectSilenceMode: (mode: SilenceMode) => void;
  onToggleIgnoreChannel?: () => void;
}

const PILL_HOST_ID = 'today-jr-player-pill';

const PILL_STYLES = `
  :host {
    display: inline-flex;
    align-items: center;
    height: 100%;
    position: relative;
    margin-right: 8px;
    font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
    user-select: none;
    z-index: 200;
    -webkit-font-smoothing: antialiased;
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
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(20, 20, 20, 0.72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: #f1f1f1;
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
    outline: 2px solid #ff0033;
    outline-offset: 2px;
  }

  .tj-rate {
    color: #ffffff;
    font-weight: 700;
  }

  .tj-sep {
    color: #909090;
  }

  .tj-wpm {
    color: #aaaaaa;
    font-weight: 500;
  }

  .tj-pill[data-state="boost"] .tj-rate {
    color: #f5a623;
  }

  .tj-pill[data-state="manual"] .tj-rate {
    color: #3ea6ff;
  }

  .tj-pill[data-state="inactive"] {
    opacity: 0.5;
  }

  .tj-pill[data-state="inactive"] .tj-rate {
    color: #aaaaaa;
  }

  .tj-compact .tj-wpm,
  .tj-compact .tj-sep {
    display: none;
  }

  /* Scroll / Quick Toast */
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
    width: 276px;
    padding: 10px;
    border-radius: 12px;
    background: rgba(24, 24, 24, 0.93);
    backdrop-filter: blur(20px) saturate(140%);
    -webkit-backdrop-filter: blur(20px) saturate(140%);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);
    color: #f1f1f1;
    font-size: 12px;
    display: none;
    flex-direction: column;
    gap: 8px;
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

  .tj-controls-body {
    display: flex;
    flex-direction: column;
    gap: 9px;
    transition: opacity 140ms ease;
  }

  .tj-controls-body[data-dimmed="true"] {
    opacity: 0.45;
  }

  .tj-pop-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .tj-pop-section-divider {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    padding-top: 9px;
  }

  .tj-pop-section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 18px;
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
    color: #f1f1f1;
  }

  .tj-seg-btn[aria-pressed="true"] {
    background: #cc0029;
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
    color: #aaaaaa;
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
    color: #f1f1f1;
  }

  .tj-preset-btn[aria-pressed="true"] {
    background: rgba(255, 0, 51, 0.16);
    border-color: #ff0033;
    color: #f1f1f1;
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
    top: 13px;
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
    height: 16px;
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

  /* Fine Stepper */
  .tj-pace-bar {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 24px;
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

  /* Bottom Power Bar - Closest to Cursor Above Badge */
  .tj-power-footer {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    padding-top: 7px;
  }

  .tj-power-bar {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 5px;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: #f1f1f1;
    font-family: inherit;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .tj-power-bar:hover {
    background: rgba(255, 255, 255, 0.06);
  }

  .tj-power-title {
    font-size: 12px;
    font-weight: 700;
    color: #f1f1f1;
  }

  .tj-power-status {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .tj-power-label {
    font-size: 11px;
    font-weight: 600;
    color: #aaaaaa;
  }

  .tj-switch-track {
    position: relative;
    width: 32px;
    height: 18px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.14);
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
    background: #ff0033;
    border-color: #ff0033;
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

/**
 * Checks whether keyboard shortcut targets are editable inputs so typing in search/comments is unaffected.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], #search-input, ytd-commentbox'));
}

export class PlayerPill {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private pillBtn: HTMLButtonElement | null = null;
  private wpmSpan: HTMLSpanElement | null = null;
  private rateSpan: HTMLSpanElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private controlsBody: HTMLDivElement | null = null;
  private popWpmEl: HTMLSpanElement | null = null;
  private popRange: HTMLInputElement | null = null;
  private popResetBtn: HTMLButtonElement | null = null;
  private popPresetButtons = new Map<number, HTMLButtonElement>();
  private modeButtons = new Map<SilenceMode, HTMLButtonElement>();
  private powerBarBtn: HTMLButtonElement | null = null;
  private powerTitleEl: HTMLSpanElement | null = null;
  private powerLabelEl: HTMLSpanElement | null = null;
  private toastTimer: number | null = null;
  private popoverOpen = false;
  private rafPending = false;
  private latestState: PillState | null = null;
  private callbacks: PillCallbacks;
  private outsideClickHandler: (e: MouseEvent) => void;
  private escapeKeyHandler: (e: KeyboardEvent) => void;

  constructor(callbacks: PillCallbacks) {
    this.callbacks = callbacks;
    this.outsideClickHandler = (event: MouseEvent) => {
      if (!this.popoverOpen || !this.host) return;
      const path = event.composedPath();
      if (!path.includes(this.host)) {
        this.setPopoverOpen(false);
      }
    };
    this.escapeKeyHandler = (event: KeyboardEvent) => {
      if (this.popoverOpen && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.setPopoverOpen(false);
        this.pillBtn?.focus();
      }
    };
    document.addEventListener('click', this.outsideClickHandler, true);
    document.addEventListener('keydown', this.escapeKeyHandler, true);
  }

  public ensureMounted(): boolean {
    const rightControls = document.querySelector('#movie_player .ytp-right-controls');
    if (!(rightControls instanceof HTMLElement)) return false;

    if (this.host && this.host.isConnected && this.host.parentElement === rightControls) {
      return true;
    }

    document.getElementById(PILL_HOST_ID)?.remove();

    const host = document.createElement('div');
    host.id = PILL_HOST_ID;
    host.dataset.todayJrPill = '1';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PILL_STYLES;

    const wrap = document.createElement('div');
    wrap.className = 'tj-wrap';

    const pillBtn = document.createElement('button');
    pillBtn.type = 'button';
    pillBtn.className = 'tj-pill';
    pillBtn.setAttribute('aria-haspopup', 'dialog');
    pillBtn.setAttribute('aria-expanded', 'false');
    pillBtn.title = 'Scroll ±5 wpm · Middle-click On/Off';

    const rateSpan = document.createElement('span');
    rateSpan.className = 'tj-rate';

    const sepSpan = document.createElement('span');
    sepSpan.className = 'tj-sep';
    sepSpan.setAttribute('aria-hidden', 'true');
    sepSpan.textContent = '·';

    const wpmSpan = document.createElement('span');
    wpmSpan.className = 'tj-wpm';

    pillBtn.append(rateSpan, sepSpan, wpmSpan);

    const toastEl = document.createElement('div');
    toastEl.className = 'tj-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');

    const popoverEl = this.buildFrostedPopover();

    wrap.append(pillBtn, toastEl, popoverEl);
    shadow.append(style, wrap);

    pillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setPopoverOpen(!this.popoverOpen);
    });

    pillBtn.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onToggleEnabled();
      }
    });

    pillBtn.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.deltaY < 0 ? 5 : -5;
        this.callbacks.onAdjustWpm(delta);
      },
      { passive: false },
    );

    pillBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.setPopoverOpen(!this.popoverOpen);
    });

    rightControls.insertBefore(host, rightControls.firstChild);

    this.host = host;
    this.shadow = shadow;
    this.pillBtn = pillBtn;
    this.wpmSpan = wpmSpan;
    this.rateSpan = rateSpan;
    this.toastEl = toastEl;
    this.popoverEl = popoverEl;

    if (this.latestState) {
      this.scheduleRender();
    }
    return true;
  }

  private buildFrostedPopover(): HTMLDivElement {
    const popover = document.createElement('div');
    popover.className = 'tj-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Today Jr! quick controls');
    popover.dataset.open = 'false';

    // Isolate popover interactions from YouTube's player hotkeys, click-to-pause, and scrubber hover
    for (const evtName of [
      'click',
      'mousedown',
      'pointerdown',
      'mousemove',
      'pointermove',
      'mouseover',
      'mouseenter',
    ] as const) {
      popover.addEventListener(evtName, (e) => e.stopPropagation());
    }
    for (const keyEvtName of ['keydown', 'keyup'] as const) {
      popover.addEventListener(keyEvtName, (e: KeyboardEvent) => {
        if (e.key !== 'Escape') {
          e.stopPropagation();
        }
      });
    }

    // Controls body ordered top -> bottom so most immediate controls sit near cursor
    const controlsBody = document.createElement('div');
    controlsBody.className = 'tj-controls-body';
    this.controlsBody = controlsBody;

    // 1. Long Pauses section (Natural 1x | Skip Dead Air | Hold Speed)
    const deadAirSection = document.createElement('div');
    deadAirSection.className = 'tj-pop-section';

    const deadAirTitle = document.createElement('span');
    deadAirTitle.className = 'tj-pop-section-title';
    deadAirTitle.textContent = 'Long Pauses';

    const seg = document.createElement('div');
    seg.className = 'tj-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Long Pauses behavior');

    const modes: Array<{ mode: SilenceMode; label: string }> = [
      { mode: 'natural', label: 'Natural 1×' },
      { mode: 'boost', label: 'Skip Dead Air' },
      { mode: 'hold', label: 'Hold Speed' },
    ];
    this.modeButtons.clear();
    for (const item of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tj-seg-btn';
      btn.textContent = item.label;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        this.callbacks.onSelectSilenceMode(item.mode);
      });
      this.modeButtons.set(item.mode, btn);
      seg.appendChild(btn);
    }
    deadAirSection.append(deadAirTitle, seg);

    // 2. Target Pace section (Header + conditional reset, presets, slider, stepper)
    const paceSection = document.createElement('div');
    paceSection.className = 'tj-pop-section tj-pop-section-divider';

    const paceHeader = document.createElement('div');
    paceHeader.className = 'tj-pop-section-header';

    const paceTitle = document.createElement('span');
    paceTitle.className = 'tj-pop-section-title';
    paceTitle.textContent = 'Target Pace';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'tj-reset-btn';
    resetBtn.textContent = '↺ 190 · Sweet Spot';
    resetBtn.title = 'Reset to 190 WPM - research-backed pace for focus and retention';
    resetBtn.hidden = true;
    resetBtn.addEventListener('click', () => {
      this.callbacks.onSetTargetWpm(OPTIMAL_LEARNING_WPM);
      this.showToast(`${OPTIMAL_LEARNING_WPM} wpm · Study Sweet Spot`);
    });
    this.popResetBtn = resetBtn;
    paceHeader.append(paceTitle, resetBtn);

    // Presets grid
    const presetsRow = document.createElement('div');
    presetsRow.className = 'tj-presets';
    presetsRow.setAttribute('role', 'group');
    presetsRow.setAttribute('aria-label', 'Target Pace presets');

    this.popPresetButtons.clear();
    for (const preset of PACE_PRESETS) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'tj-preset-btn';
      pBtn.dataset.wpm = String(preset.wpm);
      pBtn.title = preset.hint;
      pBtn.setAttribute('aria-pressed', 'false');

      const numSpan = document.createElement('span');
      numSpan.className = 'tj-preset-num';
      numSpan.textContent = String(preset.wpm);

      const tagSpan = document.createElement('span');
      tagSpan.className = 'tj-preset-tag';
      tagSpan.textContent = preset.label;

      pBtn.append(numSpan, tagSpan);
      pBtn.addEventListener('click', () => {
        this.callbacks.onSetTargetWpm(preset.wpm);
        this.showToast(`Target: ${preset.wpm} wpm (${preset.label})`);
      });

      this.popPresetButtons.set(preset.wpm, pBtn);
      presetsRow.appendChild(pBtn);
    }

    // Target WPM slider
    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'tj-pop-slider-wrap';

    const optimalTick = document.createElement('span');
    optimalTick.className = 'tj-optimal-tick';
    optimalTick.setAttribute('aria-hidden', 'true');

    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'tj-range';
    range.min = '100';
    range.max = '360';
    range.step = '5';
    range.value = String(OPTIMAL_LEARNING_WPM);
    range.setAttribute('aria-label', 'Target pace in words per minute');
    range.addEventListener('input', () => {
      const val = Number(range.value);
      const frac = sliderFillPercent(val, 100, 360) / 100;
      range.style.setProperty('--fill-frac', String(frac));
      if (this.popWpmEl) {
        this.popWpmEl.textContent = `${val} wpm`;
      }
      this.callbacks.onSetTargetWpm(val);
    });
    this.popRange = range;
    sliderWrap.append(optimalTick, range);

    // Fine stepper
    const paceBar = document.createElement('div');
    paceBar.className = 'tj-pace-bar';

    const stepper = document.createElement('div');
    stepper.className = 'tj-stepper';

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'tj-btn';
    minusBtn.textContent = '−10';
    minusBtn.setAttribute('aria-label', 'Decrease target pace by 10 WPM');
    minusBtn.addEventListener('click', () => {
      this.callbacks.onAdjustWpm(-10);
    });

    const wpmLabel = document.createElement('span');
    wpmLabel.className = 'tj-pop-wpm';
    this.popWpmEl = wpmLabel;

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'tj-btn';
    plusBtn.textContent = '+10';
    plusBtn.setAttribute('aria-label', 'Increase target pace by 10 WPM');
    plusBtn.addEventListener('click', () => {
      this.callbacks.onAdjustWpm(10);
    });

    stepper.append(minusBtn, wpmLabel, plusBtn);
    paceBar.append(stepper);

    paceSection.append(paceHeader, presetsRow, sliderWrap, paceBar);
    controlsBody.append(deadAirSection, paceSection);

    // 5. Bottom Power Bar - closest to the player badge & cursor
    const powerFooter = document.createElement('div');
    powerFooter.className = 'tj-power-footer';

    const powerBar = document.createElement('button');
    powerBar.type = 'button';
    powerBar.className = 'tj-power-bar';
    powerBar.setAttribute('role', 'switch');
    powerBar.setAttribute('aria-label', 'Enable Today Jr!');
    powerBar.setAttribute('aria-checked', 'true');
    powerBar.addEventListener('click', () => {
      this.callbacks.onToggleEnabled();
    });

    const powerTitle = document.createElement('span');
    powerTitle.className = 'tj-power-title';
    powerTitle.textContent = 'Today Jr!';
    this.powerTitleEl = powerTitle;

    const powerStatus = document.createElement('span');
    powerStatus.className = 'tj-power-status';

    const powerLabel = document.createElement('span');
    powerLabel.className = 'tj-power-label';
    powerLabel.textContent = 'On';
    this.powerLabelEl = powerLabel;

    const switchTrack = document.createElement('span');
    switchTrack.className = 'tj-switch-track';
    switchTrack.setAttribute('aria-hidden', 'true');

    powerStatus.append(powerLabel, switchTrack);
    powerBar.append(powerTitle, powerStatus);
    powerFooter.appendChild(powerBar);
    this.powerBarBtn = powerBar;

    popover.append(controlsBody, powerFooter);
    return popover;
  }

  public isPopoverOpen(): boolean {
    return this.popoverOpen;
  }

  public setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    if (this.popoverEl) {
      this.popoverEl.dataset.open = open ? 'true' : 'false';
    }
    if (this.pillBtn) {
      this.pillBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (open) {
      this.powerBarBtn?.focus();
    }
  }

  public showToast(text: string): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = text;
    this.toastEl.dataset.visible = 'true';
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) {
        this.toastEl.dataset.visible = 'false';
      }
      this.toastTimer = null;
    }, 1200);
  }

  public update(state: PillState): void {
    this.latestState = state;
    this.scheduleRender();
  }

  private scheduleRender(): void {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.renderNow();
    });
  }

  public renderSyncForTest(): void {
    this.renderNow();
  }

  private renderNow(): void {
    const state = this.latestState;
    if (!state || !this.pillBtn || !this.wpmSpan || !this.rateSpan) {
      return;
    }

    const playerEl = document.getElementById('movie_player');
    const isNarrow = playerEl ? playerEl.clientWidth < 520 : false;
    this.pillBtn.classList.toggle('tj-compact', isNarrow);

    let dataState: 'active' | 'boost' | 'manual' | 'inactive' = 'active';
    const isOff = !state.enabled || state.status === 'disabled';
    const rateText = isOff ? '1.00×' : `${state.appliedRate.toFixed(2)}×`;
    const wpmText = `${state.targetWpm} wpm`;

    if (
      isOff ||
      state.status === 'channel_ignored' ||
      state.status === 'music_bypass' ||
      state.status === 'ad_bypass' ||
      state.status === 'no_captions'
    ) {
      dataState = 'inactive';
    } else if (state.status === 'manual_override') {
      dataState = 'manual';
    } else if (state.status === 'silence_boost' || state.status === 'pre_brake') {
      dataState = 'boost';
    }

    this.pillBtn.dataset.state = dataState;
    this.rateSpan.textContent = rateText;
    this.wpmSpan.textContent = wpmText;

    if (this.controlsBody) {
      this.controlsBody.dataset.dimmed = state.enabled ? 'false' : 'true';
    }
    if (this.powerBarBtn) {
      this.powerBarBtn.setAttribute('aria-checked', state.enabled ? 'true' : 'false');
    }
    if (this.powerTitleEl) {
      this.powerTitleEl.textContent =
        state.status === 'manual_override' && state.enabled ? 'Resume Auto Pace' : 'Today Jr!';
    }
    if (this.powerLabelEl) {
      this.powerLabelEl.textContent = state.enabled ? 'On' : 'Off';
    }

    if (this.popWpmEl) {
      this.popWpmEl.textContent = wpmText;
    }
    if (this.popRange) {
      this.popRange.value = String(state.targetWpm);
      const frac = sliderFillPercent(state.targetWpm, 100, 360) / 100;
      this.popRange.style.setProperty('--fill-frac', String(frac));
    }
    const atOptimal = isOptimalLearningWpm(state.targetWpm);
    if (this.popResetBtn) {
      this.popResetBtn.hidden = atOptimal;
    }
    for (const [wpm, pBtn] of this.popPresetButtons.entries()) {
      pBtn.setAttribute('aria-pressed', wpm === state.targetWpm ? 'true' : 'false');
    }
    for (const [mode, btn] of this.modeButtons.entries()) {
      btn.setAttribute('aria-pressed', mode === state.silenceMode ? 'true' : 'false');
    }
  }

  public destroy(): void {
    document.removeEventListener('click', this.outsideClickHandler, true);
    document.removeEventListener('keydown', this.escapeKeyHandler, true);
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.host?.remove();
    this.host = null;
    this.shadow = null;
  }
}

export function buildPillStateFromSettings(
  settings: TodayJrSettings,
  status: ControllerStatus,
  speakerWpm: number | null,
  appliedRate: number,
  channelId: string,
  channelName: string,
): PillState {
  return {
    enabled: settings.enabled,
    status,
    targetWpm: settings.targetWpm,
    speakerWpm,
    appliedRate,
    channelId,
    channelName,
    isChannelIgnored: Boolean(
      channelId && settings.ignoredChannels.some((c) => c.id === channelId),
    ),
    silenceMode: settings.silenceMode,
  };
}
