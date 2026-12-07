import {
  formatClockRemaining,
  formatFinishTime,
  formatSavedDeltaLabel,
} from '../core/duration-predictor';
import {
  clamp,
  ControllerStatus,
  DurationForecast,
  SilenceMode,
  TargetTimeClamp,
  TodayJrSettings,
} from '../core/types';
import { isOptimalLearningWpm, sliderFillPercent } from '../core/ui-helpers';
import { buildPlayerPillDom, PillCallbacks, PlayerPillRefs } from './player-pill-dom';
import {
  PillPanelHandlers,
  PillPanelRefs,
  renderFitClampNote,
  syncPillPanelState,
} from './player-pill-panels';

export type { PillCallbacks } from './player-pill-dom';

export interface PillState {
  videoId: string | null;
  enabled: boolean;
  status: ControllerStatus;
  targetWpm: number;
  appliedRate: number;
  silenceMode: SilenceMode;
  forecast: DurationForecast | null;
  showPlayerTimeLeft: boolean;
  recapBackSec: number;
  hasCaptions: boolean;
  videoTargetWpmOverride: number | null;
  fitClamped: TargetTimeClamp;
  recapSnippet: string | null;
}

const PILL_HOST_ID = 'today-jr-player-pill';
const GENERIC_PILL_HOST_ID = 'today-jr-generic-pill';
const INLINE_ETA_ID = 'today-jr-time-eta';

export class PlayerPill {
  private host: HTMLDivElement | null = null;
  private activeHostId = PILL_HOST_ID;
  private isFloatingMode = false;
  private floatingVideoEl: HTMLVideoElement | null = null;
  private pillBtn: HTMLButtonElement | null = null;
  private wpmSpan: HTMLSpanElement | null = null;
  private rateSpan: HTMLSpanElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private toastTitleEl: HTMLSpanElement | null = null;
  private toastQuoteEl: HTMLSpanElement | null = null;
  private panelRefs: PillPanelRefs | null = null;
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
  private recapBtn: HTMLButtonElement | null = null;
  private powerBarBtn: HTMLButtonElement | null = null;
  private powerTitleEl: HTMLSpanElement | null = null;
  private powerLabelEl: HTMLSpanElement | null = null;
  private inlineEtaEl: HTMLSpanElement | null = null;

  private toastTimer: number | null = null;
  private rafId: number | null = null;
  private rafPending = false;
  private popoverOpen = false;
  private fitOpen = false;
  private searchOpen = false;
  private lastFitChipsKey = '';
  private lastVideoId: string | null = null;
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

  private buildPanelHandlers(): PillPanelHandlers {
    return {
      onToggleFit: () => {
        this.fitOpen = !this.fitOpen;
        if (this.fitOpen) this.searchOpen = false;
        this.renderNow();
        if (this.fitOpen) this.panelRefs?.fitInputEl.focus();
      },
      onToggleSearch: () => {
        this.searchOpen = !this.searchOpen;
        if (this.searchOpen) this.fitOpen = false;
        this.renderNow();
        if (this.searchOpen) this.panelRefs?.searchInputEl.focus();
      },
      onAfterFitApplied: (result) => {
        if (result.clamped === null) {
          this.fitOpen = false;
        }
        this.renderNow();
      },
    };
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
    this.fitOpen = false;
    this.searchOpen = false;
    this.lastFitChipsKey = '';
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.activeHostId = PILL_HOST_ID;
    this.isFloatingMode = false;
    this.floatingVideoEl = null;

    document.getElementById(PILL_HOST_ID)?.remove();

    const refs = buildPlayerPillDom(
      PILL_HOST_ID,
      this.callbacks,
      this.buildPanelHandlers(),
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

    this.assignRefs(refs);

    if (this.latestState) {
      this.scheduleRender();
    }
    return true;
  }

  /**
   * Mounts an opt-in floating pill anchored inside the bottom-right corner of a generic `<video>`.
   */
  public ensureMountedFloating(videoEl: HTMLVideoElement): boolean {
    const container =
      document.fullscreenElement instanceof HTMLElement
        ? document.fullscreenElement
        : document.body;
    if (!container) return false;

    if (
      this.host &&
      this.isFloatingMode &&
      this.host.isConnected &&
      this.host.parentElement === container &&
      this.floatingVideoEl === videoEl
    ) {
      this.updateFloatingPosition(videoEl);
      return true;
    }

    this.detachPopoverListeners();
    this.popoverOpen = false;
    this.fitOpen = false;
    this.searchOpen = false;
    this.lastFitChipsKey = '';
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    document.getElementById(GENERIC_PILL_HOST_ID)?.remove();

    const refs = buildPlayerPillDom(
      GENERIC_PILL_HOST_ID,
      this.callbacks,
      this.buildPanelHandlers(),
      () => {
        this.setPopoverOpen(!this.popoverOpen);
      },
      (text) => {
        this.showToast(text);
      },
    );

    refs.host.dataset.floating = 'true';
    refs.host.style.position = 'fixed';
    refs.host.style.zIndex = '2147483640';
    refs.host.style.margin = '0';
    refs.host.style.height = 'auto';

    this.activeHostId = GENERIC_PILL_HOST_ID;
    this.isFloatingMode = true;
    this.floatingVideoEl = videoEl;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.updateFloatingPosition(this.floatingVideoEl);
      });
      this.resizeObserver.observe(videoEl);
    }

    container.appendChild(refs.host);
    this.assignRefs(refs);
    this.updateFloatingPosition(videoEl);

    if (this.latestState) {
      this.scheduleRender();
    }
    return true;
  }

  /**
   * Repositions the opt-in floating pill smoothly above the video's bottom-right controls.
   */
  public updateFloatingPosition(videoEl: HTMLVideoElement | null = this.floatingVideoEl): void {
    if (!this.host || !this.isFloatingMode) return;
    if (!videoEl || !videoEl.isConnected) {
      this.host.style.display = 'none';
      return;
    }

    const rect = videoEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.width < 160 || rect.height < 90 || rect.bottom <= 0 || rect.top >= vh) {
      this.host.style.display = 'none';
      return;
    }

    this.isNarrowPlayer = rect.width < 520;
    this.pillBtn?.classList.toggle('tj-compact', this.isNarrowPlayer);
    this.host.style.display = 'inline-flex';

    const rightPx = clamp(vw - rect.right + 12, 12, Math.max(12, vw - 110));
    const bottomPx = clamp(vh - rect.bottom + 54, 14, Math.max(14, vh - 44));
    this.host.style.right = `${Math.round(rightPx)}px`;
    this.host.style.bottom = `${Math.round(bottomPx)}px`;
    this.host.dataset.popBelow = rect.bottom < 380 ? 'true' : 'false';
  }

  private assignRefs(refs: PlayerPillRefs): void {
    this.host = refs.host;
    this.pillBtn = refs.pillBtn;
    this.wpmSpan = refs.wpmSpan;
    this.rateSpan = refs.rateSpan;
    this.toastEl = refs.toastEl;
    this.toastTitleEl = refs.toastTitleEl;
    this.toastQuoteEl = refs.toastQuoteEl;
    this.panelRefs = refs;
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
    this.recapBtn = refs.recapBtn;
    this.powerBarBtn = refs.powerBarBtn;
    this.powerTitleEl = refs.powerTitleEl;
    this.powerLabelEl = refs.powerLabelEl;
  }

  public isPopoverOpen(): boolean {
    return this.popoverOpen;
  }

  public setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    if (this.host) {
      this.host.dataset.open = open ? 'true' : 'false';
    }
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
      this.fitOpen = false;
      this.searchOpen = false;
      this.detachPopoverListeners();
    }
  }

  public showToast(text: string, options?: { quote?: string | null; durationMs?: number }): void {
    if (!this.toastEl || !this.toastTitleEl || !this.toastQuoteEl) return;
    const quote = options?.quote?.trim() || '';
    this.toastTitleEl.textContent = text;
    if (quote) {
      this.toastEl.dataset.recap = 'true';
      this.toastQuoteEl.textContent = `“${quote}”`;
      this.toastQuoteEl.hidden = false;
    } else {
      this.toastEl.dataset.recap = 'false';
      this.toastQuoteEl.textContent = '';
      this.toastQuoteEl.hidden = true;
    }
    this.toastEl.dataset.visible = 'true';
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    const durationMs = options?.durationMs ?? (quote ? 4000 : 1200);
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) {
        this.toastEl.dataset.visible = 'false';
      }
      this.toastTimer = null;
    }, durationMs);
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
      state.status !== 'category_ignored' &&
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
      state.status === 'category_ignored' ||
      state.status === 'music_bypass' ||
      state.status === 'ad_bypass' ||
      state.status === 'no_captions'
    ) {
      dataState = 'inactive';
    } else if (state.status === 'manual_override' || state.status === 'slow_recap') {
      dataState = 'manual';
    } else if (state.status === 'silence_boost' || state.status === 'pre_brake') {
      dataState = 'boost';
    }

    this.pillBtn.dataset.state = dataState;
    this.rateSpan.textContent = rateText;
    this.wpmSpan.textContent = wpmText;

    if (this.recapBtn) {
      this.recapBtn.textContent = `↺ ${state.recapBackSec}s`;
      this.recapBtn.setAttribute('aria-label', `Replay last ${state.recapBackSec} seconds slowly`);
    }

    const forecast = state.forecast;
    const showForecast =
      state.enabled &&
      forecast !== null &&
      state.status !== 'disabled' &&
      state.status !== 'channel_ignored' &&
      state.status !== 'category_ignored' &&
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

    if (state.videoId !== this.lastVideoId) {
      this.lastVideoId = state.videoId;
      this.fitOpen = false;
      this.searchOpen = false;
      this.lastFitChipsKey = '';
      if (this.panelRefs) {
        this.panelRefs.searchInputEl.value = '';
        this.panelRefs.searchCountEl.textContent = '';
        this.panelRefs.searchResultsEl.replaceChildren();
        this.panelRefs.fitInputEl.value = '';
        this.panelRefs.fitNoteEl.hidden = true;
        this.panelRefs.fitNoteEl.textContent = '';
      }
    }

    if (this.panelRefs) {
      this.lastFitChipsKey = syncPillPanelState({
        refs: this.panelRefs,
        enabled: state.enabled,
        status: state.status,
        hasCaptions: state.hasCaptions,
        forecast: state.forecast,
        videoTargetWpmOverride: state.videoTargetWpmOverride,
        fitClamped: state.fitClamped,
        recapSnippet: state.recapSnippet,
        fitOpen: this.fitOpen,
        searchOpen: this.searchOpen,
        lastChipsKey: this.lastFitChipsKey,
        onSelectFitChip: (targetSec) => {
          const solved = this.callbacks.onApplyFitToTime?.(targetSec) ?? null;
          if (solved && this.panelRefs) {
            renderFitClampNote(this.panelRefs.fitNoteEl, solved);
            if (solved.clamped === null) {
              this.fitOpen = false;
            }
            this.renderNow();
          }
        },
      });
    }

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
    this.fitOpen = false;
    this.searchOpen = false;
    this.lastFitChipsKey = '';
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
    document.getElementById(this.activeHostId)?.remove();
    this.host = null;
    this.isFloatingMode = false;
    this.floatingVideoEl = null;
    this.pillBtn = null;
    this.wpmSpan = null;
    this.rateSpan = null;
    this.toastEl = null;
    this.toastTitleEl = null;
    this.toastQuoteEl = null;
    this.panelRefs = null;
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
    this.recapBtn = null;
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
  extras?: Partial<
    Pick<
      PillState,
      'videoId' | 'hasCaptions' | 'videoTargetWpmOverride' | 'fitClamped' | 'recapSnippet'
    >
  >,
): PillState {
  return {
    videoId: extras?.videoId ?? null,
    enabled: settings.enabled,
    status,
    targetWpm: settings.targetWpm,
    appliedRate,
    silenceMode: settings.silenceMode,
    forecast,
    showPlayerTimeLeft: settings.showPlayerTimeLeft,
    recapBackSec: settings.recapBackSec,
    hasCaptions: extras?.hasCaptions ?? false,
    videoTargetWpmOverride: extras?.videoTargetWpmOverride ?? null,
    fitClamped: extras?.fitClamped ?? null,
    recapSnippet: extras?.recapSnippet ?? null,
  };
}
