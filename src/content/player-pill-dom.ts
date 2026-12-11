import {
  FitToTimeResult,
  OPTIMAL_LEARNING_WPM,
  SilenceMode,
  TranscriptSearchResult,
} from '../core/types';
import {
  PACE_PRESETS,
  resolveDualSpeedBounds,
  resolveDualThumbZIndices,
  sliderFillPercent,
  SPEED_AXIS_MAX,
  SPEED_AXIS_MIN,
} from '../core/ui-helpers';
import { buildPillPanelDom, PillPanelHandlers, PillPanelRefs } from './player-pill-panels';
import { PILL_STYLES } from './player-pill-styles';

export interface PillCallbacks {
  onToggleEnabled: () => void;
  onAdjustWpm: (deltaWpm: number, immediate?: boolean) => void;
  onSetTargetWpm: (targetWpm: number, immediate?: boolean) => void;
  onSelectSilenceMode: (mode: SilenceMode) => void;
  onSetSpeedBounds?: (minSpeed: number, maxSpeed: number, immediate?: boolean) => void;
  onTriggerSlowRecap?: () => void;
  onApplyFitToTime?: (targetRemainingSec: number) => FitToTimeResult | null;
  onClearFitToTime?: () => void;
  onSearchTranscript?: (query: string, maxResults?: number) => TranscriptSearchResult;
  onSeekToTime?: (timeSec: number) => boolean;
}

export interface PlayerPillRefs extends PillPanelRefs {
  host: HTMLDivElement;
  pillBtn: HTMLButtonElement;
  rateSpan: HTMLSpanElement;
  wpmSpan: HTMLSpanElement;
  toastEl: HTMLDivElement;
  toastTitleEl: HTMLSpanElement;
  toastQuoteEl: HTMLSpanElement;
  popoverEl: HTMLDivElement;
  popForecastEl: HTMLDivElement;
  popForecastRemEl: HTMLSpanElement;
  popForecastDiffEl: HTMLSpanElement;
  popForecastEndsEl: HTMLSpanElement;
  controlsBody: HTMLDivElement;
  popWpmEl: HTMLSpanElement;
  popRange: HTMLInputElement;
  popResetBtn: HTMLButtonElement;
  popPresetButtons: Map<number, HTMLButtonElement>;
  modeButtons: Map<SilenceMode, HTMLButtonElement>;
  popSpeedBoundsReadout: HTMLSpanElement;
  popDualRangeFill: HTMLDivElement;
  popMinSpeedRange: HTMLInputElement;
  popMaxSpeedRange: HTMLInputElement;
  recapBtn: HTMLButtonElement;
  powerBarBtn: HTMLButtonElement;
  powerTitleEl: HTMLSpanElement;
  powerLabelEl: HTMLSpanElement;
}

function buildFrostedPopover(
  callbacks: PillCallbacks,
  panelHandlers: PillPanelHandlers,
  onShowToast: (text: string) => void,
): Omit<
  PlayerPillRefs,
  'host' | 'pillBtn' | 'rateSpan' | 'wpmSpan' | 'toastEl' | 'toastTitleEl' | 'toastQuoteEl'
> {
  const popoverEl = document.createElement('div');
  popoverEl.className = 'tj-popover';
  popoverEl.setAttribute('role', 'dialog');
  popoverEl.setAttribute('aria-label', 'Today Jr! quick controls');
  popoverEl.dataset.open = 'false';

  // Isolate interactive popover events from YouTube's click-to-pause and hotkeys,
  // while letting pointer/mouse movement bubble so YouTube's player bar doesn't autohide.
  for (const evtName of [
    'click',
    'mousedown',
    'pointerdown',
    'input',
    'change',
    'submit',
  ] as const) {
    popoverEl.addEventListener(evtName, (e) => e.stopPropagation());
  }
  for (const keyEvtName of ['keydown', 'keyup'] as const) {
    popoverEl.addEventListener(keyEvtName, (e: KeyboardEvent) => {
      if (e.key !== 'Escape') {
        e.stopPropagation();
      }
    });
  }

  const panelRefs = buildPillPanelDom(callbacks, panelHandlers);

  const controlsBody = document.createElement('div');
  controlsBody.className = 'tj-controls-body';

  const popForecastEl = document.createElement('div');
  popForecastEl.className = 'tj-pop-forecast';
  popForecastEl.hidden = true;

  const forecastLeft = document.createElement('span');
  forecastLeft.className = 'tj-pop-forecast-left';

  const popForecastRemEl = document.createElement('span');
  popForecastRemEl.className = 'tj-pop-rem';

  const popForecastDiffEl = document.createElement('span');
  popForecastDiffEl.className = 'tj-pop-diff';

  forecastLeft.append(popForecastRemEl, popForecastDiffEl);

  const forecastRight = document.createElement('span');
  forecastRight.className = 'tj-pop-forecast-right';

  const popForecastEndsEl = document.createElement('span');
  popForecastEndsEl.className = 'tj-pop-ends';

  forecastRight.append(popForecastEndsEl, panelRefs.fitToggleBtn, panelRefs.fitActiveChipBtn);
  popForecastEl.append(forecastLeft, forecastRight);

  // 1. Long Pauses section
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
  const modeButtons = new Map<SilenceMode, HTMLButtonElement>();
  for (const item of modes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tj-seg-btn';
    btn.textContent = item.label;
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      callbacks.onSelectSilenceMode(item.mode);
    });
    modeButtons.set(item.mode, btn);
    seg.appendChild(btn);
  }
  deadAirSection.append(deadAirTitle, seg);

  // 2. Target Pace section
  const paceSection = document.createElement('div');
  paceSection.className = 'tj-pop-section tj-pop-section-divider';

  const paceHeader = document.createElement('div');
  paceHeader.className = 'tj-pop-section-header';

  const paceTitle = document.createElement('span');
  paceTitle.className = 'tj-pop-section-title';
  paceTitle.textContent = 'Target Pace';

  const popResetBtn = document.createElement('button');
  popResetBtn.type = 'button';
  popResetBtn.className = 'tj-reset-btn';
  popResetBtn.textContent = '↺ 190 · Sweet Spot';
  popResetBtn.title = 'Reset to 190 WPM - research-backed pace for focus and retention';
  popResetBtn.hidden = true;
  popResetBtn.addEventListener('click', () => {
    callbacks.onSetTargetWpm(OPTIMAL_LEARNING_WPM, true);
    onShowToast(`${OPTIMAL_LEARNING_WPM} wpm · Study Sweet Spot`);
  });
  paceHeader.append(paceTitle, popResetBtn);

  const presetsRow = document.createElement('div');
  presetsRow.className = 'tj-presets';
  presetsRow.setAttribute('role', 'group');
  presetsRow.setAttribute('aria-label', 'Target Pace presets');

  const popPresetButtons = new Map<number, HTMLButtonElement>();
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
      callbacks.onSetTargetWpm(preset.wpm, true);
      onShowToast(`Target: ${preset.wpm} wpm (${preset.label})`);
    });

    popPresetButtons.set(preset.wpm, pBtn);
    presetsRow.appendChild(pBtn);
  }

  const sliderWrap = document.createElement('div');
  sliderWrap.className = 'tj-pop-slider-wrap';

  const optimalTick = document.createElement('span');
  optimalTick.className = 'tj-optimal-tick';
  optimalTick.setAttribute('aria-hidden', 'true');

  const popWpmEl = document.createElement('span');
  popWpmEl.className = 'tj-pop-wpm';

  const popRange = document.createElement('input');
  popRange.type = 'range';
  popRange.className = 'tj-range';
  popRange.min = '100';
  popRange.max = '360';
  popRange.step = '5';
  popRange.value = String(OPTIMAL_LEARNING_WPM);
  popRange.setAttribute('aria-label', 'Target pace in words per minute');
  popRange.addEventListener('input', () => {
    const val = Number(popRange.value);
    const frac = sliderFillPercent(val, 100, 360) / 100;
    popRange.style.setProperty('--fill-frac', String(frac));
    popWpmEl.textContent = `${val} wpm`;
    callbacks.onSetTargetWpm(val, false);
  });
  popRange.addEventListener('change', () => {
    callbacks.onSetTargetWpm(Number(popRange.value), true);
  });
  sliderWrap.append(optimalTick, popRange);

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
    callbacks.onAdjustWpm(-10, true);
  });

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'tj-btn';
  plusBtn.textContent = '+10';
  plusBtn.setAttribute('aria-label', 'Increase target pace by 10 WPM');
  plusBtn.addEventListener('click', () => {
    callbacks.onAdjustWpm(10, true);
  });

  stepper.append(minusBtn, popWpmEl, plusBtn);

  const recapBtn = document.createElement('button');
  recapBtn.type = 'button';
  recapBtn.className = 'tj-btn tj-recap-btn';
  recapBtn.textContent = '↺ 5s';
  recapBtn.title = 'Slow Recap (Alt+Shift+Left) - replay last few seconds slowly';
  recapBtn.setAttribute('aria-label', 'Replay last 5 seconds slowly');
  recapBtn.addEventListener('click', () => {
    callbacks.onTriggerSlowRecap?.();
  });

  const paceActions = document.createElement('div');
  paceActions.className = 'tj-pace-actions';
  paceActions.append(panelRefs.searchToggleBtn, recapBtn);

  paceBar.append(stepper, paceActions);

  paceSection.append(paceHeader, presetsRow, sliderWrap, paceBar, panelRefs.searchPanelEl);

  // 3. Speed Limits section (compact dual-range slider)
  const limitsSection = document.createElement('div');
  limitsSection.className = 'tj-pop-section tj-pop-section-divider';

  const limitsHeader = document.createElement('div');
  limitsHeader.className = 'tj-pop-section-header';

  const limitsTitle = document.createElement('span');
  limitsTitle.className = 'tj-pop-section-title';
  limitsTitle.textContent = 'Speed Limits';

  const popSpeedBoundsReadout = document.createElement('span');
  popSpeedBoundsReadout.className = 'tj-pop-limits-readout';
  popSpeedBoundsReadout.textContent = '0.85× to 2.25×';

  limitsHeader.append(limitsTitle, popSpeedBoundsReadout);

  const dualRangeWrap = document.createElement('div');
  dualRangeWrap.className = 'tj-dual-range';

  const dualTrack = document.createElement('div');
  dualTrack.className = 'tj-dual-track';

  const popDualRangeFill = document.createElement('div');
  popDualRangeFill.className = 'tj-dual-fill';
  dualTrack.appendChild(popDualRangeFill);

  const popMinSpeedRange = document.createElement('input');
  popMinSpeedRange.type = 'range';
  popMinSpeedRange.className = 'tj-dual-input';
  popMinSpeedRange.min = String(SPEED_AXIS_MIN);
  popMinSpeedRange.max = String(SPEED_AXIS_MAX);
  popMinSpeedRange.step = '0.05';
  popMinSpeedRange.value = '0.85';
  popMinSpeedRange.setAttribute('aria-label', 'Minimum playback speed');

  const popMaxSpeedRange = document.createElement('input');
  popMaxSpeedRange.type = 'range';
  popMaxSpeedRange.className = 'tj-dual-input';
  popMaxSpeedRange.min = String(SPEED_AXIS_MIN);
  popMaxSpeedRange.max = String(SPEED_AXIS_MAX);
  popMaxSpeedRange.step = '0.05';
  popMaxSpeedRange.value = '2.25';
  popMaxSpeedRange.setAttribute('aria-label', 'Maximum playback speed');

  const syncDualThumbs = (changed: 'min' | 'max', immediate: boolean) => {
    const bounds = resolveDualSpeedBounds(
      changed,
      Number(popMinSpeedRange.value),
      Number(popMaxSpeedRange.value),
    );
    popMinSpeedRange.value = String(bounds.minSpeed);
    popMaxSpeedRange.value = String(bounds.maxSpeed);
    popSpeedBoundsReadout.textContent = `${bounds.minSpeed.toFixed(2)}× to ${bounds.maxSpeed.toFixed(2)}×`;
    const minPct = sliderFillPercent(bounds.minSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX);
    const maxPct = sliderFillPercent(bounds.maxSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX);
    popDualRangeFill.style.left = `${minPct}%`;
    popDualRangeFill.style.width = `${Math.max(0, maxPct - minPct)}%`;
    const { minZ, maxZ } = resolveDualThumbZIndices(bounds.minSpeed, bounds.maxSpeed);
    popMinSpeedRange.style.zIndex = minZ;
    popMaxSpeedRange.style.zIndex = maxZ;
    callbacks.onSetSpeedBounds?.(bounds.minSpeed, bounds.maxSpeed, immediate);
  };

  popMinSpeedRange.addEventListener('input', () => syncDualThumbs('min', false));
  popMinSpeedRange.addEventListener('change', () => syncDualThumbs('min', true));
  popMaxSpeedRange.addEventListener('input', () => syncDualThumbs('max', false));
  popMaxSpeedRange.addEventListener('change', () => syncDualThumbs('max', true));

  dualRangeWrap.append(dualTrack, popMinSpeedRange, popMaxSpeedRange);
  limitsSection.append(limitsHeader, dualRangeWrap);

  controlsBody.append(deadAirSection, paceSection, limitsSection);

  // 3. Bottom Power Bar - closest to the player badge & cursor
  const powerFooter = document.createElement('div');
  powerFooter.className = 'tj-power-footer';

  const powerBarBtn = document.createElement('button');
  powerBarBtn.type = 'button';
  powerBarBtn.className = 'tj-power-bar';
  powerBarBtn.setAttribute('role', 'switch');
  powerBarBtn.setAttribute('aria-label', 'Enable Today Jr!');
  powerBarBtn.setAttribute('aria-checked', 'true');
  powerBarBtn.addEventListener('click', () => {
    callbacks.onToggleEnabled();
  });

  const powerTitleEl = document.createElement('span');
  powerTitleEl.className = 'tj-power-title';
  powerTitleEl.textContent = 'Today Jr!';

  const powerStatus = document.createElement('span');
  powerStatus.className = 'tj-power-status';

  const powerLabelEl = document.createElement('span');
  powerLabelEl.className = 'tj-power-label';
  powerLabelEl.textContent = 'On';

  const switchTrack = document.createElement('span');
  switchTrack.className = 'tj-switch-track';
  switchTrack.setAttribute('aria-hidden', 'true');

  powerStatus.append(powerLabelEl, switchTrack);
  powerBarBtn.append(powerTitleEl, powerStatus);
  powerFooter.appendChild(powerBarBtn);

  popoverEl.append(
    panelRefs.recapPeekEl,
    popForecastEl,
    panelRefs.fitPanelEl,
    controlsBody,
    powerFooter,
  );

  return {
    popoverEl,
    popForecastEl,
    popForecastRemEl,
    popForecastDiffEl,
    popForecastEndsEl,
    controlsBody,
    popWpmEl,
    popRange,
    popResetBtn,
    popPresetButtons,
    modeButtons,
    popSpeedBoundsReadout,
    popDualRangeFill,
    popMinSpeedRange,
    popMaxSpeedRange,
    recapBtn,
    powerBarBtn,
    powerTitleEl,
    powerLabelEl,
    ...panelRefs,
  };
}

/**
 * Builds the shadow-DOM player pill host and wires button/slider/wheel events.
 */
export function buildPlayerPillDom(
  hostId: string,
  callbacks: PillCallbacks,
  panelHandlers: PillPanelHandlers,
  onTogglePopover: () => void,
  onShowToast: (text: string) => void,
): PlayerPillRefs {
  const host = document.createElement('div');
  host.id = hostId;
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

  const toastTitleEl = document.createElement('span');
  toastTitleEl.className = 'tj-toast-title';

  const toastQuoteEl = document.createElement('span');
  toastQuoteEl.className = 'tj-toast-quote';
  toastQuoteEl.hidden = true;
  toastEl.append(toastTitleEl, toastQuoteEl);

  const popoverRefs = buildFrostedPopover(callbacks, panelHandlers, onShowToast);

  wrap.append(pillBtn, toastEl, popoverRefs.popoverEl);
  shadow.append(style, wrap);

  pillBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onTogglePopover();
  });

  pillBtn.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onToggleEnabled();
    }
  });

  pillBtn.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 5 : -5;
      callbacks.onAdjustWpm(delta, false);
    },
    { passive: false },
  );

  pillBtn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onTogglePopover();
  });

  return {
    host,
    pillBtn,
    rateSpan,
    wpmSpan,
    toastEl,
    toastTitleEl,
    toastQuoteEl,
    ...popoverRefs,
  };
}
