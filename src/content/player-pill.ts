import {
  formatClockRemaining,
  formatFinishTime,
  formatSavedDeltaLabel,
} from '../core/duration-predictor';
import { ControllerStatus, DurationForecast, SilenceMode, TodayJrSettings } from '../core/types';
import { isOptimalLearningWpm, sliderFillPercent } from '../core/ui-helpers';
import { buildPlayerPillDom, PillCallbacks } from './player-pill-dom';

export type { PillCallbacks } from './player-pill-dom';

export interface PillState {
  enabled: boolean;
  status: ControllerStatus;
  targetWpm: number;
  appliedRate: number;
  silenceMode: SilenceMode;
  forecast: DurationForecast | null;
  showPlayerTimeLeft: boolean;
}

const PILL_HOST_ID = 'today-jr-player-pill';
const INLINE_ETA_ID = 'today-jr-time-eta';

export class PlayerPill {
  private host: HTMLDivElement | null = null;
  private pillBtn: HTMLButtonElement | null = null;
  private wpmSpan: HTMLSpanElement | null = null;
  private rateSpan: HTMLSpanElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private popForecastEl: HTMLDivElement | null = null;
  private popForecastRemEl: HTMLSpanElement | null = null;
  private popForecastDiffEl: HTMLSpanElement | null = null;
  private popForecastEndsEl: HTMLSpanElement | null = null;
  private controlsBody: HTMLDivElement | null = null;
  private popWpmEl: HTMLSpanElement | null = null;
  private popRange: HTMLInputElement | null = null;
  private popResetBtn: HTMLButtonElement | null = null;
  private popPresetButtons = new Map<number, HTMLButtonElement>();
  private modeButtons = new Map<SilenceMode, HTMLButtonElement>();
  private powerBarBtn: HTMLButtonElement | null = null;
  private powerTitleEl: HTMLSpanElement | null = null;
  private powerLabelEl: HTMLSpanElement | null = null;
  private inlineEtaEl: HTMLSpanElement | null = null;

  private toastTimer: number | null = null;
  private rafId: number | null = null;
  private rafPending = false;
  private popoverOpen = false;
  private docListenersAttached = false;
  private isNarrowPlayer = false;
  private resizeObserver: ResizeObserver | null = null;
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
  }

  private attachPopoverListeners(): void {
    if (this.docListenersAttached) return;
    document.addEventListener('click', this.outsideClickHandler, true);
    document.addEventListener('keydown', this.escapeKeyHandler, true);
    this.docListenersAttached = true;
  }

  private detachPopoverListeners(): void {
    if (!this.docListenersAttached) return;
    document.removeEventListener('click', this.outsideClickHandler, true);
    document.removeEventListener('keydown', this.escapeKeyHandler, true);
    this.docListenersAttached = false;
  }

  public ensureMounted(): boolean {
    const rightControls = document.querySelector('#movie_player .ytp-right-controls');
    if (!(rightControls instanceof HTMLElement)) return false;

    if (this.host && this.host.isConnected && this.host.parentElement === rightControls) {
      return true;
    }

    // Reset transient open/listener state if rebuilding DOM after player replacement
    this.detachPopoverListeners();
    this.popoverOpen = false;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    document.getElementById(PILL_HOST_ID)?.remove();

    const refs = buildPlayerPillDom(
      PILL_HOST_ID,
      this.callbacks,
      () => {
        this.setPopoverOpen(!this.popoverOpen);
      },
      (text) => {
        this.showToast(text);
      },
    );

    const playerEl = document.getElementById('movie_player');
    this.isNarrowPlayer = playerEl ? playerEl.clientWidth < 520 : false;
    if (playerEl && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.isNarrowPlayer = entry.contentRect.width < 520;
        this.pillBtn?.classList.toggle('tj-compact', this.isNarrowPlayer);
        if (this.latestState) {
          this.syncInlineEta(this.latestState);
        }
      });
      this.resizeObserver.observe(playerEl);
    }

    rightControls.insertBefore(refs.host, rightControls.firstChild);

    this.host = refs.host;
    this.pillBtn = refs.pillBtn;
    this.wpmSpan = refs.wpmSpan;
    this.rateSpan = refs.rateSpan;
    this.toastEl = refs.toastEl;
    this.popoverEl = refs.popoverEl;
    this.popForecastEl = refs.popForecastEl;
    this.popForecastRemEl = refs.popForecastRemEl;
    this.popForecastDiffEl = refs.popForecastDiffEl;
    this.popForecastEndsEl = refs.popForecastEndsEl;
    this.controlsBody = refs.controlsBody;
    this.popWpmEl = refs.popWpmEl;
    this.popRange = refs.popRange;
    this.popResetBtn = refs.popResetBtn;
    this.popPresetButtons = refs.popPresetButtons;
    this.modeButtons = refs.modeButtons;
    this.powerBarBtn = refs.powerBarBtn;
    this.powerTitleEl = refs.powerTitleEl;
    this.powerLabelEl = refs.powerLabelEl;

    if (this.latestState) {
      this.scheduleRender();
    }
    return true;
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
      this.attachPopoverListeners();
      this.powerBarBtn?.focus();
    } else {
      this.detachPopoverListeners();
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
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.rafPending = false;
      this.renderNow();
    });
  }

  public renderSyncForTest(): void {
    this.renderNow();
  }

  private removeInlineEta(): void {
    this.inlineEtaEl?.remove();
    this.inlineEtaEl = null;
    document.getElementById(INLINE_ETA_ID)?.remove();
  }

  private syncInlineEta(state: PillState): void {
    const forecast = state.forecast;
    const activeForecast =
      state.enabled &&
      forecast !== null &&
      state.status !== 'disabled' &&
      state.status !== 'channel_ignored' &&
      state.status !== 'music_bypass' &&
      state.status !== 'ad_bypass';

    if (!state.showPlayerTimeLeft || !activeForecast || this.isNarrowPlayer || !forecast) {
      this.removeInlineEta();
      return;
    }

    const timeDisplay = document.querySelector('#movie_player .ytp-time-display');
    if (!(timeDisplay instanceof HTMLElement)) {
      this.removeInlineEta();
      return;
    }

    if (
      !this.inlineEtaEl ||
      !this.inlineEtaEl.isConnected ||
      this.inlineEtaEl.parentElement !== timeDisplay
    ) {
      document.getElementById(INLINE_ETA_ID)?.remove();
      const span = document.createElement('span');
      span.id = INLINE_ETA_ID;
      span.style.marginLeft = '6px';
      span.style.color = '#dddddd';
      span.style.opacity = '0.88';
      span.style.fontVariantNumeric = 'tabular-nums';
      span.style.fontSize = 'inherit';
      span.style.pointerEvents = 'auto';
      timeDisplay.appendChild(span);
      this.inlineEtaEl = span;
    }

    const approx = forecast.isApproximate ? '~' : '';
    const remClock = formatClockRemaining(forecast.predictedRemainingWallSec);
    const savedLabel = formatSavedDeltaLabel(forecast.predictedRemainingSavedSec);
    const endsClock = formatFinishTime(forecast.predictedRemainingWallSec);
    this.inlineEtaEl.textContent = `· ${approx}${remClock} left`;
    this.inlineEtaEl.title = `Adjusted remaining time at ${state.targetWpm} WPM (${savedLabel} · Ends ${endsClock})`;
  }

  private renderNow(): void {
    const state = this.latestState;
    if (!state || !this.pillBtn || !this.wpmSpan || !this.rateSpan) {
      return;
    }

    this.pillBtn.classList.toggle('tj-compact', this.isNarrowPlayer);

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

    const forecast = state.forecast;
    const showForecast =
      state.enabled &&
      forecast !== null &&
      state.status !== 'disabled' &&
      state.status !== 'channel_ignored' &&
      state.status !== 'music_bypass' &&
      state.status !== 'ad_bypass';

    if (
      this.popForecastEl &&
      this.popForecastRemEl &&
      this.popForecastDiffEl &&
      this.popForecastEndsEl
    ) {
      if (showForecast && forecast) {
        this.popForecastEl.hidden = false;
        const approx = forecast.isApproximate ? '~' : '';
        this.popForecastRemEl.textContent = `${approx}${formatClockRemaining(forecast.predictedRemainingWallSec)} left`;
        const hasDiff = Math.abs(forecast.predictedRemainingSavedSec) >= 1;
        this.popForecastDiffEl.hidden = !hasDiff;
        this.popForecastDiffEl.textContent = hasDiff
          ? `· ${formatSavedDeltaLabel(forecast.predictedRemainingSavedSec)}`
          : '';
        this.popForecastEndsEl.textContent = `Ends ${formatFinishTime(forecast.predictedRemainingWallSec)}`;
      } else {
        this.popForecastEl.hidden = true;
      }
    }

    this.syncInlineEta(state);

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

  /**
   * Unmounts the pill DOM cleanly during YouTube SPA navigation while preserving the instance.
   */
  public unmount(): void {
    this.detachPopoverListeners();
    this.popoverOpen = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.rafPending = false;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.removeInlineEta();
    this.host?.remove();
    this.host = null;
    this.pillBtn = null;
    this.wpmSpan = null;
    this.rateSpan = null;
    this.toastEl = null;
    this.popoverEl = null;
    this.popForecastEl = null;
    this.popForecastRemEl = null;
    this.popForecastDiffEl = null;
    this.popForecastEndsEl = null;
    this.controlsBody = null;
    this.popWpmEl = null;
    this.popRange = null;
    this.popResetBtn = null;
    this.popPresetButtons.clear();
    this.modeButtons.clear();
    this.powerBarBtn = null;
    this.powerTitleEl = null;
    this.powerLabelEl = null;
  }

  public destroy(): void {
    this.unmount();
    this.latestState = null;
  }
}

export function buildPillStateFromSettings(
  settings: TodayJrSettings,
  status: ControllerStatus,
  appliedRate: number,
  forecast: DurationForecast | null = null,
): PillState {
  return {
    enabled: settings.enabled,
    status,
    targetWpm: settings.targetWpm,
    appliedRate,
    silenceMode: settings.silenceMode,
    forecast,
    showPlayerTimeLeft: settings.showPlayerTimeLeft,
  };
}
