import { formatClockRemaining, formatFinishTime, formatSavedDeltaLabel } from '../core/time-format';
import {
  clamp,
  ControllerStatus,
  DurationForecast,
  SilenceMode,
  TargetTimeClamp,
  TodayJrSettings,
} from '../core/types';
import {
  isForecastControllable,
  isOptimalLearningWpm,
  resolveDualSpeedBounds,
  resolveDualThumbZIndices,
  sliderFillPercent,
  SPEED_AXIS_MAX,
  SPEED_AXIS_MIN,
} from '../core/ui-helpers';
import { setLiveStatusNote } from '../shared/live-tools-view';
import { buildPlayerPillDom, PillCallbacks, PlayerPillRefs } from './player-pill-dom';
import { PillPanelHandlers, renderFitClampNote, syncPillPanelState } from './player-pill-panels';

export type { PillCallbacks };

export interface PillState {
  videoId: string | null;
  enabled: boolean;
  status: ControllerStatus;
  targetWpm: number;
  appliedRate: number;
  silenceMode: SilenceMode;
  minSpeed: number;
  maxSpeed: number;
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
  private refs: PlayerPillRefs | null = null;
  private activeHostId = PILL_HOST_ID;
  private isFloatingMode = false;
  private floatingVideoEl: HTMLVideoElement | null = null;
  private inlineEtaEl: HTMLSpanElement | null = null;

  private toastTimer: number | null = null;
  private playerKeepAliveTimer: number | null = null;
  private hostHovered = false;
  private playerClassObserver: MutationObserver | null = null;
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
      if (!this.popoverOpen || !this.refs) return;
      if (!event.composedPath().includes(this.refs.host)) {
        this.setPopoverOpen(false);
      }
    };
    this.escapeKeyHandler = (event: KeyboardEvent) => {
      if (this.popoverOpen && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.setPopoverOpen(false);
        this.refs?.pillBtn.focus();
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
        if (this.fitOpen) this.refs?.fitInputEl.focus();
      },
      onClearFit: () => {
        this.fitOpen = false;
        if (this.refs) {
          setLiveStatusNote(this.refs.fitNoteEl, '', '');
        }
        this.callbacks.onClearFitToTime?.();
        this.renderNow();
      },
      onToggleSearch: () => {
        this.searchOpen = !this.searchOpen;
        if (this.searchOpen) this.fitOpen = false;
        this.renderNow();
        if (this.searchOpen) this.refs?.searchInputEl.focus();
      },
      onAfterFitApplied: (result) => {
        if (result.clamped === null) {
          this.fitOpen = false;
        }
        this.renderNow();
      },
    };
  }

  private resetTransientUiForMount(): void {
    this.hostHovered = false;
    this.stopPlayerKeepAlive();
    this.playerClassObserver?.disconnect();
    this.playerClassObserver = null;
    this.detachPopoverListeners();
    this.popoverOpen = false;
    this.fitOpen = false;
    this.searchOpen = false;
    this.lastFitChipsKey = '';
    this.refs?.cancelPendingSearch();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private createPillRefs(hostId: string): PlayerPillRefs {
    document.getElementById(hostId)?.remove();
    return buildPlayerPillDom(
      hostId,
      this.callbacks,
      this.buildPanelHandlers(),
      () => {
        this.setPopoverOpen(!this.popoverOpen);
      },
      (text) => {
        this.showToast(text);
      },
    );
  }

  public ensureMounted(): boolean {
    const rightControls = document.querySelector('#movie_player .ytp-right-controls');
    if (!(rightControls instanceof HTMLElement)) return false;

    if (this.refs && this.refs.host.isConnected && this.refs.host.parentElement === rightControls) {
      return true;
    }

    this.resetTransientUiForMount();
    this.activeHostId = PILL_HOST_ID;
    this.isFloatingMode = false;
    this.floatingVideoEl = null;

    const refs = this.createPillRefs(PILL_HOST_ID);
    const playerEl = document.getElementById('movie_player');
    this.isNarrowPlayer = playerEl ? playerEl.clientWidth < 520 : false;
    if (playerEl && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.isNarrowPlayer = entry.contentRect.width < 520;
        this.refs?.pillBtn.classList.toggle('tj-compact', this.isNarrowPlayer);
        if (this.latestState) {
          this.syncInlineEta(this.latestState);
        }
      });
      this.resizeObserver.observe(playerEl);
    }

    rightControls.insertBefore(refs.host, rightControls.firstChild);
    this.refs = refs;

    refs.host.addEventListener('mouseenter', () => {
      this.hostHovered = true;
      if (this.popoverOpen) {
        this.startPlayerKeepAlive();
      }
    });
    refs.host.addEventListener('mouseleave', () => {
      this.hostHovered = false;
      this.stopPlayerKeepAlive();
    });
    if (playerEl && typeof MutationObserver !== 'undefined') {
      this.playerClassObserver = new MutationObserver(() => {
        if (this.popoverOpen && !this.hostHovered && playerEl.classList.contains('ytp-autohide')) {
          this.setPopoverOpen(false);
        }
      });
      this.playerClassObserver.observe(playerEl, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }

    if (this.latestState) {
      this.scheduleRender();
    }
    return true;
  }

  /**
   * Mounts an opt-in floating pill anchored inside the bottom-right corner of a generic `<video>`,
   * skipping native `<video>` fullscreen hosts where browsers do not render child elements.
   */
  public ensureMountedFloating(videoEl: HTMLVideoElement): boolean {
    const fsEl = document.fullscreenElement;
    const container =
      fsEl instanceof HTMLElement && !(fsEl instanceof HTMLMediaElement) ? fsEl : document.body;
    if (!container) return false;

    if (
      this.refs &&
      this.isFloatingMode &&
      this.refs.host.isConnected &&
      this.refs.host.parentElement === container &&
      this.floatingVideoEl === videoEl
    ) {
      this.updateFloatingPosition(videoEl);
      return true;
    }

    this.resetTransientUiForMount();
    const refs = this.createPillRefs(GENERIC_PILL_HOST_ID);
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
    this.refs = refs;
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
    const refs = this.refs;
    if (!refs || !this.isFloatingMode) return;
    if (!videoEl || !videoEl.isConnected) {
      refs.host.style.display = 'none';
      return;
    }

    const rect = videoEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.width < 160 || rect.height < 90 || rect.bottom <= 0 || rect.top >= vh) {
      refs.host.style.display = 'none';
      return;
    }

    this.isNarrowPlayer = rect.width < 520;
    refs.pillBtn.classList.toggle('tj-compact', this.isNarrowPlayer);
    refs.host.style.display = 'inline-flex';

    const rightPx = clamp(vw - rect.right + 12, 12, Math.max(12, vw - 110));
    const bottomPx = clamp(vh - rect.bottom + 54, 14, Math.max(14, vh - 44));
    refs.host.style.right = `${Math.round(rightPx)}px`;
    refs.host.style.bottom = `${Math.round(bottomPx)}px`;
    refs.host.dataset.popBelow = rect.bottom < 380 ? 'true' : 'false';
  }

  public isPopoverOpen(): boolean {
    return this.popoverOpen;
  }

  public setPopoverOpen(open: boolean): void {
    this.popoverOpen = open;
    if (this.refs) {
      this.refs.host.dataset.open = open ? 'true' : 'false';
      this.refs.popoverEl.dataset.open = open ? 'true' : 'false';
      this.refs.pillBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (open) {
      this.attachPopoverListeners();
      if (this.hostHovered || this.refs?.host.matches(':hover')) {
        this.hostHovered = true;
        this.startPlayerKeepAlive();
      }
      this.refs?.powerBarBtn.focus();
    } else {
      this.fitOpen = false;
      this.searchOpen = false;
      this.stopPlayerKeepAlive();
      this.detachPopoverListeners();
    }
  }

  private pulsePlayerActivity(): void {
    if (!this.popoverOpen || !this.hostHovered || this.isFloatingMode) return;
    const playerEl = document.getElementById('movie_player');
    if (!playerEl) return;
    playerEl.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));
  }

  private startPlayerKeepAlive(): void {
    this.stopPlayerKeepAlive();
    if (this.isFloatingMode) return;
    this.pulsePlayerActivity();
    this.playerKeepAliveTimer = window.setInterval(() => {
      this.pulsePlayerActivity();
    }, 1500);
  }

  private stopPlayerKeepAlive(): void {
    if (this.playerKeepAliveTimer !== null) {
      window.clearInterval(this.playerKeepAliveTimer);
      this.playerKeepAliveTimer = null;
    }
  }

  public showToast(text: string, options?: { quote?: string | null; durationMs?: number }): void {
    const refs = this.refs;
    if (!refs) return;
    const quote = options?.quote?.trim() || '';
    refs.toastTitleEl.textContent = text;
    if (quote) {
      refs.toastEl.dataset.recap = 'true';
      refs.toastQuoteEl.textContent = `“${quote}”`;
      refs.toastQuoteEl.hidden = false;
    } else {
      refs.toastEl.dataset.recap = 'false';
      refs.toastQuoteEl.textContent = '';
      refs.toastQuoteEl.hidden = true;
    }
    refs.toastEl.dataset.visible = 'true';
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    const durationMs = options?.durationMs ?? (quote ? 4000 : 1200);
    this.toastTimer = window.setTimeout(() => {
      if (this.refs) {
        this.refs.toastEl.dataset.visible = 'false';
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
    const activeForecast = forecast !== null && isForecastControllable(state.enabled, state.status);

    if (!state.showPlayerTimeLeft || !activeForecast || this.isNarrowPlayer || !forecast) {
      this.removeInlineEta();
      return;
    }

    const durationEl = document.querySelector('#movie_player .ytp-time-display .ytp-time-duration');
    const timeContainer =
      (durationEl?.parentElement instanceof HTMLElement ? durationEl.parentElement : null) ??
      document.querySelector('#movie_player .ytp-time-display .ytp-time-wrapper') ??
      document.querySelector('#movie_player .ytp-time-display');
    if (!(timeContainer instanceof HTMLElement)) {
      this.removeInlineEta();
      return;
    }

    if (
      !this.inlineEtaEl ||
      !this.inlineEtaEl.isConnected ||
      this.inlineEtaEl.parentElement !== timeContainer
    ) {
      document.getElementById(INLINE_ETA_ID)?.remove();
      const span = document.createElement('span');
      span.id = INLINE_ETA_ID;
      span.style.display = 'inline';
      span.style.marginLeft = '6px';
      span.style.color = '#dddddd';
      span.style.opacity = '0.88';
      span.style.fontVariantNumeric = 'tabular-nums';
      span.style.fontSize = 'inherit';
      span.style.lineHeight = 'inherit';
      span.style.whiteSpace = 'nowrap';
      span.style.flexShrink = '0';
      span.style.pointerEvents = 'auto';
      timeContainer.appendChild(span);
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
    const refs = this.refs;
    if (!state || !refs) return;

    refs.pillBtn.classList.toggle('tj-compact', this.isNarrowPlayer);

    let dataState: 'active' | 'boost' | 'manual' | 'inactive' = 'active';
    const isOff = !state.enabled || state.status === 'disabled';
    const rateText = isOff ? '1.00×' : `${state.appliedRate.toFixed(2)}×`;
    const wpmText = `${state.targetWpm} wpm`;

    if (!isForecastControllable(state.enabled, state.status) || state.status === 'no_captions') {
      dataState = 'inactive';
    } else if (state.status === 'manual_override' || state.status === 'slow_recap') {
      dataState = 'manual';
    } else if (state.status === 'silence_boost' || state.status === 'pre_brake') {
      dataState = 'boost';
    }

    refs.pillBtn.dataset.state = dataState;
    refs.rateSpan.textContent = rateText;
    refs.wpmSpan.textContent = wpmText;

    refs.recapBtn.textContent = `↺ ${state.recapBackSec}s`;
    refs.recapBtn.setAttribute('aria-label', `Replay last ${state.recapBackSec} seconds slowly`);

    const forecast = state.forecast;
    const showForecast = forecast !== null && isForecastControllable(state.enabled, state.status);

    if (showForecast && forecast) {
      refs.popForecastEl.hidden = false;
      const approx = forecast.isApproximate ? '~' : '';
      refs.popForecastRemEl.textContent = `${approx}${formatClockRemaining(forecast.predictedRemainingWallSec)} left`;
      const hasDiff = Math.abs(forecast.predictedRemainingSavedSec) >= 1;
      refs.popForecastDiffEl.hidden = !hasDiff;
      refs.popForecastDiffEl.textContent = hasDiff
        ? `· ${formatSavedDeltaLabel(forecast.predictedRemainingSavedSec)}`
        : '';
      refs.popForecastEndsEl.textContent = `Ends ${formatFinishTime(forecast.predictedRemainingWallSec)}`;
    } else {
      refs.popForecastEl.hidden = true;
    }

    this.syncInlineEta(state);

    if (state.videoId !== this.lastVideoId) {
      this.lastVideoId = state.videoId;
      this.fitOpen = false;
      this.searchOpen = false;
      this.lastFitChipsKey = '';
      refs.cancelPendingSearch();
      refs.searchInputEl.value = '';
      refs.searchCountEl.textContent = '';
      refs.searchResultsEl.replaceChildren();
      refs.fitInputEl.value = '';
      setLiveStatusNote(refs.fitNoteEl, '', '');
    }

    this.lastFitChipsKey = syncPillPanelState({
      refs,
      enabled: state.enabled,
      status: state.status,
      hasCaptions: state.hasCaptions,
      forecast: state.forecast,
      videoTargetWpmOverride: state.videoTargetWpmOverride,
      recapSnippet: state.recapSnippet,
      fitOpen: this.fitOpen,
      searchOpen: this.searchOpen,
      lastChipsKey: this.lastFitChipsKey,
      onSelectFitChip: (targetSec) => {
        const solved = this.callbacks.onApplyFitToTime?.(targetSec) ?? null;
        if (solved && this.refs) {
          renderFitClampNote(this.refs.fitNoteEl, solved);
          if (solved.clamped === null) {
            this.fitOpen = false;
          }
          this.renderNow();
        }
      },
    });

    refs.controlsBody.dataset.dimmed = state.enabled ? 'false' : 'true';
    refs.powerBarBtn.setAttribute('aria-checked', state.enabled ? 'true' : 'false');
    refs.powerTitleEl.textContent =
      state.status === 'manual_override' && state.enabled ? 'Resume Auto Pace' : 'Today Jr!';
    refs.powerLabelEl.textContent = state.enabled ? 'On' : 'Off';

    refs.popWpmEl.textContent = wpmText;
    refs.popRange.value = String(state.targetWpm);
    const frac = sliderFillPercent(state.targetWpm, 100, 360) / 100;
    refs.popRange.style.setProperty('--fill-frac', String(frac));
    refs.popResetBtn.hidden = isOptimalLearningWpm(state.targetWpm);

    for (const [wpm, pBtn] of refs.popPresetButtons.entries()) {
      pBtn.setAttribute('aria-pressed', wpm === state.targetWpm ? 'true' : 'false');
    }
    for (const [mode, btn] of refs.modeButtons.entries()) {
      btn.setAttribute('aria-pressed', mode === state.silenceMode ? 'true' : 'false');
    }

    const bounds = resolveDualSpeedBounds('min', state.minSpeed, state.maxSpeed);
    refs.popMinSpeedRange.value = String(bounds.minSpeed);
    refs.popMaxSpeedRange.value = String(bounds.maxSpeed);
    refs.popSpeedBoundsReadout.textContent = `${bounds.minSpeed.toFixed(2)}× to ${bounds.maxSpeed.toFixed(2)}×`;
    const minPct = sliderFillPercent(bounds.minSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX);
    const maxPct = sliderFillPercent(bounds.maxSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX);
    refs.popDualRangeFill.style.left = `${minPct}%`;
    refs.popDualRangeFill.style.width = `${Math.max(0, maxPct - minPct)}%`;
    const { minZ, maxZ } = resolveDualThumbZIndices(bounds.minSpeed, bounds.maxSpeed);
    refs.popMinSpeedRange.style.zIndex = minZ;
    refs.popMaxSpeedRange.style.zIndex = maxZ;
  }

  /**
   * Unmounts the pill DOM cleanly during YouTube SPA navigation while preserving the instance.
   */
  public unmount(): void {
    this.hostHovered = false;
    this.stopPlayerKeepAlive();
    this.playerClassObserver?.disconnect();
    this.playerClassObserver = null;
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
    if (this.refs) {
      this.refs.cancelPendingSearch();
      this.refs.popPresetButtons.clear();
      this.refs.modeButtons.clear();
      this.refs.host.remove();
      this.refs = null;
    }
    document.getElementById(this.activeHostId)?.remove();
    this.isFloatingMode = false;
    this.floatingVideoEl = null;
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
    minSpeed: settings.minSpeed,
    maxSpeed: settings.maxSpeed,
    forecast,
    showPlayerTimeLeft: settings.showPlayerTimeLeft,
    recapBackSec: settings.recapBackSec,
    hasCaptions: extras?.hasCaptions ?? false,
    videoTargetWpmOverride: extras?.videoTargetWpmOverride ?? null,
    fitClamped: extras?.fitClamped ?? null,
    recapSnippet: extras?.recapSnippet ?? null,
  };
}
