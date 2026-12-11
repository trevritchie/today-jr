import {
  findCategoryRule,
  getChannelMode,
  resolveEffectiveSettings,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import { SpeedController } from '../core/speed-controller';
import { formatClockRemaining } from '../core/time-format';
import { searchTranscript } from '../core/transcript-search';
import {
  ControllerStatus,
  DEFAULT_SETTINGS,
  DurationForecast,
  FitToTimeResult,
  SilenceMode,
  SmartPacingCue,
  TodayJrCommand,
  TodayJrSettings,
  TranscriptSearchResult,
  TranscriptTimeline,
  UiTheme,
  VideoTelemetry,
} from '../core/types';
import { computeToolbarBadgeState } from '../core/ui-helpers';
import { isExtensionRuntimeAvailable } from '../shared/browser-api';
import { isEditableEventTarget } from '../shared/dom-helpers';
import { debug } from '../shared/log';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import { ForecastCache } from './forecast-cache';
import { buildPillStateFromSettings, PillCallbacks, PillState } from './player-pill';
import { RecapController } from './recap-controller';
import { createSessionPillCallbacks, postRuntimeMessageSafe } from './session-runtime-router';
import { StatsAccumulator } from './stats-accumulator';

export type PlaybackBypassState = 'ad_bypass' | 'speedmaster' | 'music_bypass' | 'live' | null;

export interface TelemetryMetadata {
  title: string;
  channelId: string;
  channelName: string;
  youtubeTheme?: UiTheme;
  sourceKind?: 'youtube' | 'generic';
  siteOrigin?: string;
  category?: string;
}

export interface PlaybackSessionHooks {
  getScopeId: () => string | null | undefined;
  getCategory?: () => string | null | undefined;
  getTelemetryMeta: () => TelemetryMetadata;
  getBypassState?: () => PlaybackBypassState;
  shouldShowToast?: () => boolean;
  canUpdateBadge?: () => boolean;
  onSyncUi: (
    state: PillState,
    video: HTMLVideoElement | null,
    activeVideoId: string | null,
  ) => void;
  onShowToast?: (text: string, options?: { quote?: string | null; durationMs?: number }) => void;
  onLoadedMetadata?: (video: HTMLVideoElement) => void;
  onVideoPlay?: (video: HTMLVideoElement) => void;
  onTeardown?: () => void;
}

interface FixedTickOutcome {
  status: ControllerStatus;
  rate: number;
  writeRate: boolean;
  clearRecap: boolean;
}

const TICK_INTERVAL_MS = 250;
const REWIND_PAUSE_THRESHOLD_MS = 10_000;
const REWIND_BACK_SEC = 1.5;

/**
 * Shared MV3 content-script session coordinating adaptive WPM control, rate writes,
 * forecast caching, recap state, stats accumulation, settings sync, and clean teardown.
 */
export class PlaybackSession {
  private readonly hooks: PlaybackSessionHooks;
  private readonly settingsWriter = createSettingsWriter({ throttleMs: 1000 });
  private readonly controller = new SpeedController(DEFAULT_SETTINGS);
  private readonly lifecycleAbort = new AbortController();
  private readonly stats = new StatsAccumulator();
  private readonly recap = new RecapController();
  private readonly forecast = new ForecastCache();

  private settings: TodayJrSettings = { ...DEFAULT_SETTINGS };
  private initialized = false;
  private orphaned = false;
  private unsubscribeSettings: (() => void) | null = null;

  private activeVideoId: string | null = null;
  private boundVideoEl: HTMLVideoElement | null = null;
  private timeline: TranscriptTimeline | null = null;

  private manualOverride = false;
  private lastWrittenRate = 1.0;
  private lastStatus: ControllerStatus = 'idle';
  private lastSpeakerWpm: number | null = null;
  private lastAppliedRate = 1.0;
  private lastPacingCue: SmartPacingCue = null;

  private tickIntervalId: number | null = null;
  private lastTickWallMs = 0;
  private pausedAtWallMs: number | null = null;
  private lastBadgeKey = '';
  private lastBadgeRate: number | null = null;

  private readonly onPlayBound = (): void => {
    const video = this.boundVideoEl;
    if (this.orphaned || !video) return;
    const pausedAt = this.pausedAtWallMs;
    this.pausedAtWallMs = null;

    if (this.shouldRewindOnResume(video, pausedAt)) {
      video.currentTime = Math.max(0, video.currentTime - REWIND_BACK_SEC);
      this.emitToast('Rewound 1.5s');
    }

    this.stats.resetMediaClock();
    this.lastTickWallMs = performance.now();
    this.hooks.onVideoPlay?.(video);
    this.startTickLoop();
    this.runSingleTick(true);
  };

  private readonly onPauseBound = (): void => {
    if (this.orphaned) return;
    this.pausedAtWallMs = this.boundVideoEl && !this.boundVideoEl.ended ? Date.now() : null;
    this.lastTickWallMs = performance.now();
    this.stats.resetMediaClock();
    this.flushStatsDelta(true);
    this.syncUiAndBadge();
  };

  private readonly onSeekedBound = (): void => {
    const video = this.boundVideoEl;
    if (this.orphaned || !video) return;
    this.pausedAtWallMs = null;
    this.stats.resetMediaClock();
    this.recap.handleSeeked(video.currentTime);
    this.runSingleTick(true);
  };

  private readonly onRateChangeBound = (): void => {
    const video = this.boundVideoEl;
    if (this.orphaned || !video || !this.activeVideoId) return;
    const bypass = this.hooks.getBypassState?.() ?? null;
    if (!this.isSpeechControlActive(bypass)) {
      return;
    }

    if (Math.abs(video.playbackRate - this.lastWrittenRate) > 0.02) {
      this.recap.clear();
      this.manualOverride = true;
      this.lastStatus = 'manual_override';
      this.lastAppliedRate = video.playbackRate;
      this.syncUiAndBadge();
    }
  };

  private readonly onLoadedMetadataBound = (): void => {
    if (this.orphaned || !this.boundVideoEl) return;
    if (this.hooks.onLoadedMetadata) {
      this.hooks.onLoadedMetadata(this.boundVideoEl);
      return;
    }
    this.syncUiAndBadge();
  };

  constructor(hooks: PlaybackSessionHooks) {
    this.hooks = hooks;
  }

  public getSignal(): AbortSignal {
    return this.lifecycleAbort.signal;
  }

  public isOrphaned(): boolean {
    return this.orphaned;
  }

  public isContextValid(): boolean {
    return !this.orphaned && isExtensionRuntimeAvailable();
  }

  public getSettings(): TodayJrSettings {
    return this.settings;
  }

  private isSpeechControlActive(bypass = this.hooks.getBypassState?.() ?? null): boolean {
    return (
      this.settings.enabled &&
      !this.isScopeIgnored() &&
      !this.isCategoryIgnored() &&
      bypass !== 'ad_bypass' &&
      bypass !== 'speedmaster' &&
      bypass !== 'music_bypass' &&
      bypass !== 'live'
    );
  }

  private shouldRewindOnResume(video: HTMLVideoElement, pausedAtWallMs: number | null): boolean {
    const bypass = this.hooks.getBypassState?.() ?? null;
    return (
      this.settings.enabled &&
      this.settings.rewindOnResume &&
      !this.recap.isActive() &&
      !this.isScopeIgnored() &&
      !this.isCategoryIgnored() &&
      !this.manualOverride &&
      bypass !== 'ad_bypass' &&
      bypass !== 'live' &&
      pausedAtWallMs !== null &&
      Date.now() - pausedAtWallMs >= REWIND_PAUSE_THRESHOLD_MS &&
      !video.ended &&
      Number.isFinite(video.currentTime) &&
      video.currentTime > 2.0
    );
  }

  private resolveFixedTick(
    bypass: PlaybackBypassState,
    videoRate: number,
  ): FixedTickOutcome | 'speedmaster' | null {
    if (!this.settings.enabled) {
      return { status: 'disabled', rate: videoRate, writeRate: false, clearRecap: false };
    }
    if (bypass === 'ad_bypass') {
      return { status: 'ad_bypass', rate: videoRate, writeRate: false, clearRecap: false };
    }
    if (bypass === 'speedmaster') {
      return 'speedmaster';
    }
    if (bypass === 'live') {
      return { status: 'idle', rate: videoRate, writeRate: false, clearRecap: false };
    }
    if (this.isScopeIgnored()) {
      return { status: 'channel_ignored', rate: 1.0, writeRate: true, clearRecap: true };
    }
    if (this.isCategoryIgnored()) {
      return { status: 'category_ignored', rate: 1.0, writeRate: true, clearRecap: true };
    }
    if (bypass === 'music_bypass') {
      return { status: 'music_bypass', rate: 1.0, writeRate: true, clearRecap: false };
    }
    return null;
  }

  private getBaseEffectiveSettings(settings: TodayJrSettings = this.settings): TodayJrSettings {
    return resolveEffectiveSettings(settings, this.hooks.getScopeId(), this.hooks.getCategory?.());
  }

  public getEffectiveSettings(): TodayJrSettings {
    const base = this.getBaseEffectiveSettings();
    const overrideWpm = this.forecast.getVideoTargetWpmOverride();
    return overrideWpm !== null ? { ...base, targetWpm: overrideWpm } : base;
  }

  public getVideoTargetWpmOverride(): number | null {
    return this.forecast.getVideoTargetWpmOverride();
  }

  public isScopeIgnored(): boolean {
    const scopeId = this.hooks.getScopeId()?.trim();
    return scopeId ? getChannelMode(this.settings, scopeId) === 'off' : false;
  }

  public isCategoryIgnored(): boolean {
    const mode = getChannelMode(this.settings, this.hooks.getScopeId());
    if (mode !== 'global') return false;
    return findCategoryRule(this.settings, this.hooks.getCategory?.())?.mode === 'off';
  }

  public getActiveVideoId(): string | null {
    return this.activeVideoId;
  }

  public setActiveVideoId(videoId: string | null): void {
    this.activeVideoId = videoId;
  }

  public getBoundVideo(): HTMLVideoElement | null {
    return this.boundVideoEl;
  }

  public getTimeline(): TranscriptTimeline | null {
    return this.timeline;
  }

  public hasTimeline(): boolean {
    return Boolean(this.timeline && this.timeline.words.length > 0);
  }

  public getStatus(): ControllerStatus {
    return this.lastStatus;
  }

  public getAppliedRate(): number {
    return this.lastAppliedRate;
  }

  public isManualOverride(): boolean {
    return this.manualOverride;
  }

  public hasActivePlayback(): boolean {
    return Boolean(
      this.activeVideoId &&
      this.boundVideoEl &&
      !this.boundVideoEl.paused &&
      !this.boundVideoEl.ended,
    );
  }

  public refreshSettings(): void {
    this.controller.setSettings(this.getEffectiveSettings());
  }

  public createPillCallbacks(): PillCallbacks {
    return createSessionPillCallbacks(this);
  }

  /**
   * Loads persisted settings once, wires settings sync listeners, and registers lifecycle flushes.
   * Safe against duplicate calls (idempotent).
   */
  public async init(): Promise<boolean> {
    if (!this.isContextValid()) return false;
    if (this.initialized) {
      return !this.orphaned;
    }
    this.initialized = true;

    try {
      this.settings = await loadSettings();
      if (this.orphaned) return false;
      this.settingsWriter.syncObserved(this.settings);
      this.refreshSettings();
    } catch {
      this.settings = { ...DEFAULT_SETTINGS };
    }

    const { signal } = this.lifecycleAbort;
    this.unsubscribeSettings = onSettingsChanged((merged) => {
      if (!this.isContextValid()) {
        this.teardown(false);
        return;
      }
      if (this.settingsWriter.hasPending() || this.settingsWriter.matchesLastWritten(merged)) {
        return;
      }
      const wasEnabled = this.settings.enabled;
      const prevSavedWpm = this.getBaseEffectiveSettings(this.settings).targetWpm;
      const nextSavedWpm = this.getBaseEffectiveSettings(merged).targetWpm;
      if (prevSavedWpm !== nextSavedWpm) {
        this.forecast.clearFit();
      }
      this.settingsWriter.syncObserved(merged);
      this.settings = merged;
      this.refreshSettings();

      if (!merged.enabled) {
        this.recap.clear();
        if (wasEnabled || this.manualOverride) {
          this.manualOverride = false;
          if (this.boundVideoEl && (this.hooks.getBypassState?.() ?? null) !== 'ad_bypass') {
            this.writePlaybackRate(1.0);
          }
        }
        this.lastAppliedRate = this.boundVideoEl ? this.boundVideoEl.playbackRate : 1.0;
        this.lastStatus = 'disabled';
      } else {
        if (!wasEnabled) {
          this.manualOverride = false;
        }
        if (this.activeVideoId) {
          this.runSingleTick(true);
        }
      }
      this.syncUiAndBadge();
    });

    window.addEventListener(
      'pagehide',
      () => {
        this.flushStatsDelta(true);
        void this.settingsWriter.flush();
      },
      { signal },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          this.flushStatsDelta(true);
        }
      },
      { signal },
    );

    return !this.orphaned;
  }

  private setVideoListeners(video: HTMLVideoElement, attach: boolean): void {
    const entries: Array<[string, EventListener]> = [
      ['play', this.onPlayBound],
      ['pause', this.onPauseBound],
      ['seeked', this.onSeekedBound],
      ['ratechange', this.onRateChangeBound],
      ['loadedmetadata', this.onLoadedMetadataBound],
    ];
    for (const [evt, fn] of entries) {
      if (attach) {
        video.addEventListener(evt, fn);
      } else {
        video.removeEventListener(evt, fn);
      }
    }
  }

  public bindVideo(video: HTMLVideoElement | null): HTMLVideoElement | null {
    if (this.orphaned || !video) return null;
    if (video === this.boundVideoEl) return video;

    this.detachVideo();
    this.boundVideoEl = video;
    this.stats.resetMediaClock();
    this.setVideoListeners(video, true);

    return video;
  }

  public detachVideo(): void {
    if (!this.boundVideoEl) return;
    this.setVideoListeners(this.boundVideoEl, false);
    this.boundVideoEl = null;
    this.stats.resetMediaClock();
  }

  public setTimeline(nextTimeline: TranscriptTimeline | null, snap = true): void {
    this.timeline = nextTimeline;
    this.forecast.invalidateTable();
    this.controller.setTimeline(nextTimeline);
    if (snap && this.activeVideoId) {
      this.runSingleTick(true);
    }
  }

  public resetVideoState(): void {
    this.flushStatsDelta(true);
    this.stopTickLoop();
    this.activeVideoId = null;
    this.timeline = null;
    this.forecast.reset();
    this.manualOverride = false;
    this.pausedAtWallMs = null;
    this.recap.clear();
    this.stats.reset();
    this.lastStatus = 'idle';
    this.lastSpeakerWpm = null;
    this.lastAppliedRate = 1.0;
    this.lastPacingCue = null;
    this.controller.setTimeline(null);
    this.controller.reset();
  }

  public writePlaybackRate(rate: number): void {
    const video = this.boundVideoEl;
    if (!video) return;
    try {
      (video as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = true;
    } catch {
      // Ignore readonly/unsupported preservesPitch
    }
    if (Math.abs(video.playbackRate - rate) < 0.005) {
      this.lastWrittenRate = video.playbackRate;
      return;
    }
    video.playbackRate = rate;
    this.lastWrittenRate = video.playbackRate;
  }

  public computeActiveForecast(): DurationForecast | null {
    const bypass = this.hooks.getBypassState?.() ?? null;
    if (!this.isSpeechControlActive(bypass) && bypass !== 'speedmaster') return null;
    return this.forecast.computeForecast({
      activeVideoId: this.activeVideoId,
      video: this.boundVideoEl,
      timeline: this.timeline,
      manualOverride: this.manualOverride,
      effective: this.getEffectiveSettings(),
    });
  }

  private finishFixedTick(status: ControllerStatus, rate: number, writeRate = false): void {
    this.lastStatus = status;
    this.lastSpeakerWpm = null;
    this.lastAppliedRate = rate;
    this.lastPacingCue = null;
    if (writeRate) {
      this.writePlaybackRate(rate);
    }
    this.syncUiAndBadge();
  }

  public runSingleTick(snapOnSeek = false): void {
    if (!this.isContextValid()) {
      this.teardown(false);
      return;
    }

    try {
      const video = this.boundVideoEl;
      if (!this.activeVideoId || !video) {
        this.lastStatus = 'idle';
        this.syncUiAndBadge();
        return;
      }

      const nowMs = performance.now();
      const dtWallSec =
        this.lastTickWallMs > 0
          ? Math.min(1.0, Math.max(0.01, (nowMs - this.lastTickWallMs) / 1000))
          : 0.25;
      this.lastTickWallMs = nowMs;

      const fixed = this.resolveFixedTick(
        this.hooks.getBypassState?.() ?? null,
        video.playbackRate,
      );
      if (fixed === 'speedmaster') {
        this.syncUiAndBadge();
        return;
      }
      if (fixed && fixed.status !== 'music_bypass') {
        if (fixed.clearRecap) this.recap.clear();
        this.finishFixedTick(fixed.status, fixed.rate, fixed.writeRate);
        return;
      }

      let snapAfterRecap = snapOnSeek;
      const recapStep = this.recap.evaluateTick(video.currentTime);
      if (recapStep === 'resumed') {
        this.emitToast('Auto pace resumed');
        snapAfterRecap = true;
      } else if (recapStep !== 'inactive') {
        this.writePlaybackRate(recapStep.recapRate);
        this.lastStatus = 'slow_recap';
        this.lastAppliedRate = recapStep.recapRate;
        this.lastPacingCue = null;
        this.syncUiAndBadge();
        return;
      }

      if (fixed) {
        this.finishFixedTick(fixed.status, fixed.rate, fixed.writeRate);
        return;
      }

      if (this.manualOverride) {
        this.lastStatus = 'manual_override';
        this.lastAppliedRate = video.playbackRate;
        this.lastPacingCue = null;
        this.syncUiAndBadge();
        return;
      }

      const result = snapAfterRecap
        ? this.controller.onSeek(video.currentTime)
        : this.controller.tick(video.currentTime, dtWallSec);

      this.lastStatus = result.status;
      this.lastSpeakerWpm = result.speakerWpm;
      this.lastAppliedRate = result.appliedRate;
      this.lastPacingCue = result.pacingCue ?? null;

      this.writePlaybackRate(result.appliedRate);
      this.stats.recordTick(video, dtWallSec, result.appliedRate, result.status);
      this.flushStatsDelta(false);

      this.syncUiAndBadge();
    } catch (err) {
      debug('Tick failed cleanly:', err);
    }
  }

  public startTickLoop(): void {
    if (this.orphaned || this.tickIntervalId !== null) return;
    this.lastTickWallMs = performance.now();
    this.tickIntervalId = window.setInterval(() => {
      const video = this.boundVideoEl;
      if (!video || video.paused || video.ended) {
        this.lastTickWallMs = performance.now();
        return;
      }
      this.runSingleTick(false);
    }, TICK_INTERVAL_MS);
  }

  public stopTickLoop(): void {
    if (this.tickIntervalId !== null) {
      window.clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
    this.lastTickWallMs = 0;
  }

  public syncUiAndBadge(): void {
    if (this.orphaned) return;

    const pillState = buildPillStateFromSettings(
      this.getEffectiveSettings(),
      this.lastStatus,
      this.lastAppliedRate,
      this.computeActiveForecast(),
      {
        videoId: this.activeVideoId,
        hasCaptions: this.hasTimeline(),
        videoTargetWpmOverride: this.forecast.getVideoTargetWpmOverride(),
        fitClamped: this.forecast.getFitClamped(),
        recapSnippet: this.recap.getActiveSnippet(),
      },
    );
    this.hooks.onSyncUi(pillState, this.boundVideoEl, this.activeVideoId);

    if (!this.activeVideoId) {
      this.lastBadgeRate = null;
      this.sendBadgeUpdate('', false);
      return;
    }

    const badge = computeToolbarBadgeState(
      this.settings.showToolbarBadge,
      this.settings.enabled,
      this.lastStatus,
      this.lastAppliedRate,
      this.lastBadgeRate,
    );
    this.lastBadgeRate = badge.displayedRate;
    this.sendBadgeUpdate(badge.text, badge.active);
  }

  public sendBadgeUpdate(text: string, active: boolean): void {
    if (!this.isContextValid()) {
      this.teardown(false);
      return;
    }
    if (this.hooks.canUpdateBadge && !this.hooks.canUpdateBadge()) {
      return;
    }
    const key = `${active ? '1' : '0'}:${text}`;
    if (key === this.lastBadgeKey) return;
    this.lastBadgeKey = key;

    postRuntimeMessageSafe(
      { type: 'TJ_UPDATE_BADGE', text, active },
      () => this.isContextValid(),
      () => this.teardown(false),
    );
  }

  public flushStatsDelta(force = false): void {
    this.stats.flush(
      force,
      () => this.isContextValid(),
      () => this.teardown(false),
    );
  }

  private persistSettings(next: TodayJrSettings, immediate = true): void {
    this.settings = this.settingsWriter.save(next);
    this.refreshSettings();
    if (immediate) {
      void this.settingsWriter.flush();
    }
  }

  private emitToast(text: string, options?: { quote?: string | null; durationMs?: number }): void {
    if (this.hooks.shouldShowToast && !this.hooks.shouldShowToast()) {
      return;
    }
    this.hooks.onShowToast?.(text, options);
  }

  public async toggleEnabledOrResume(): Promise<void> {
    if (this.orphaned) return;
    if (this.manualOverride && this.settings.enabled) {
      this.manualOverride = false;
      this.emitToast('Today Jr! Auto resumed');
      this.runSingleTick(true);
      return;
    }

    const nextEnabled = !this.settings.enabled;
    this.manualOverride = false;
    this.recap.clear();
    this.persistSettings({ ...this.settings, enabled: nextEnabled }, true);
    this.emitToast(
      nextEnabled ? `Today Jr! On (${this.getEffectiveSettings().targetWpm} WPM)` : 'Today Jr! Off',
    );
    if (!nextEnabled && (this.hooks.getBypassState?.() ?? null) !== 'ad_bypass') {
      this.writePlaybackRate(1.0);
      this.lastAppliedRate = 1.0;
      this.lastStatus = 'disabled';
    } else {
      this.runSingleTick(true);
    }
    this.syncUiAndBadge();
  }

  private applyScopedWpmTarget(nextWpm: number, immediate: boolean, toastText?: string): void {
    this.forecast.clearFit();
    this.persistSettings(
      updateScopedPaceSettings(
        this.settings,
        this.hooks.getScopeId(),
        {
          targetWpm: Math.max(80, Math.min(450, Math.round(nextWpm))),
        },
        this.hooks.getCategory?.(),
      ),
      immediate,
    );
    if (toastText) this.emitToast(toastText);
    this.runSingleTick(true);
    this.syncUiAndBadge();
  }

  public async adjustTargetWpm(deltaWpm: number, immediate = false): Promise<void> {
    if (this.orphaned) return;
    const sign = deltaWpm > 0 ? '+' : '−';
    this.applyScopedWpmTarget(
      this.getEffectiveSettings().targetWpm + deltaWpm,
      immediate,
      `${sign}${Math.abs(deltaWpm)} wpm`,
    );
  }

  public async setTargetWpmDirect(targetWpm: number, immediate = false): Promise<void> {
    if (this.orphaned) return;
    this.applyScopedWpmTarget(targetWpm, immediate);
  }

  public async setSilenceMode(mode: SilenceMode): Promise<void> {
    if (this.orphaned) return;
    this.persistSettings(
      updateScopedPaceSettings(
        this.settings,
        this.hooks.getScopeId(),
        { silenceMode: mode },
        this.hooks.getCategory?.(),
      ),
      true,
    );
    const effective = this.getEffectiveSettings();
    const label =
      mode === 'natural'
        ? 'Natural 1.0×'
        : mode === 'hold'
          ? 'Hold Speed'
          : `Skip Dead Air (${effective.silenceBoostSpeed.toFixed(2)}×)`;
    this.emitToast(`Long Pauses: ${label}`);
    this.runSingleTick(true);
    this.syncUiAndBadge();
  }

  public async setSpeedBounds(
    minSpeed: number,
    maxSpeed: number,
    immediate = false,
  ): Promise<void> {
    if (this.orphaned) return;
    this.persistSettings(
      updateScopedPaceSettings(
        this.settings,
        this.hooks.getScopeId(),
        { minSpeed, maxSpeed },
        this.hooks.getCategory?.(),
      ),
      immediate,
    );
    this.runSingleTick(true);
    this.syncUiAndBadge();
  }

  public triggerSlowRecap(): boolean {
    const video = this.boundVideoEl;
    const bypass = this.hooks.getBypassState?.() ?? null;
    if (
      this.orphaned ||
      !this.activeVideoId ||
      !video ||
      (!this.isSpeechControlActive(bypass) && bypass !== 'music_bypass')
    ) {
      return false;
    }
    if (!Number.isFinite(video.currentTime) || video.currentTime < 0.5) {
      return false;
    }

    const plan = this.recap.trigger({
      video,
      timeline: this.timeline,
      backSec: this.settings.recapBackSec,
      currentAppliedRate: this.lastAppliedRate || video.playbackRate,
      configuredRecapSpeed: this.settings.recapSpeed,
    });

    this.manualOverride = false;
    this.pausedAtWallMs = null;
    this.stats.resetMediaClock();
    this.writePlaybackRate(plan.recapRate);
    this.lastStatus = 'slow_recap';
    this.lastAppliedRate = plan.recapRate;
    this.emitToast(plan.toastTitle, plan.toastOptions);

    if (video.paused) {
      this.startTickLoop();
      void video.play?.().catch?.(() => {});
    }
    this.syncUiAndBadge();
    return true;
  }

  public applyFitToTime(targetRemainingSec: number): FitToTimeResult | null {
    if (this.orphaned || !this.activeVideoId || !this.isSpeechControlActive()) {
      return null;
    }

    const solved = this.forecast.solveFit({
      timeline: this.timeline,
      video: this.boundVideoEl,
      baseSettings: this.getBaseEffectiveSettings(),
      targetRemainingSec,
    });
    if (!solved) return null;

    this.manualOverride = false;
    this.recap.clear();
    this.refreshSettings();
    this.runSingleTick(true);
    this.syncUiAndBadge();
    this.emitToast(`Fit: ${solved.targetWpm} wpm`);
    return solved;
  }

  public clearFitToTime(): void {
    if (this.orphaned) return;
    this.forecast.clearFit();
    this.refreshSettings();
    this.runSingleTick(true);
    this.syncUiAndBadge();
    this.emitToast(`Restored ${this.getEffectiveSettings().targetWpm} wpm`);
  }

  public searchActiveTranscript(query: string, maxResults = 40): TranscriptSearchResult {
    return searchTranscript(this.timeline, query, maxResults);
  }

  public seekToTranscriptTime(timeSec: number): boolean {
    const video = this.boundVideoEl;
    if (this.orphaned || !this.activeVideoId || !video || !Number.isFinite(timeSec)) {
      return false;
    }
    const maxDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : Number.POSITIVE_INFINITY;
    const nextSec = Math.max(0, Math.min(maxDur, timeSec));
    this.recap.clear();
    this.pausedAtWallMs = null;
    this.stats.resetMediaClock();
    video.currentTime = nextSec;
    this.runSingleTick(true);
    this.syncUiAndBadge();
    this.emitToast(`Jumped to ${formatClockRemaining(nextSec)}`);
    return true;
  }

  public clearManualOverride(): VideoTelemetry {
    this.manualOverride = false;
    this.recap.clear();
    this.runSingleTick(true);
    return this.buildTelemetry();
  }

  public handleCommand(command: TodayJrCommand): boolean {
    if (!this.activeVideoId || isEditableEventTarget(document.activeElement)) return false;
    if (command === 'toggle-enabled') void this.toggleEnabledOrResume();
    else if (command === 'increase-wpm') void this.adjustTargetWpm(10, true);
    else if (command === 'decrease-wpm') void this.adjustTargetWpm(-10, true);
    else if (command === 'slow-recap') return this.triggerSlowRecap();
    return true;
  }

  public buildTelemetry(): VideoTelemetry {
    const video = this.boundVideoEl;
    const isPlaying = Boolean(this.activeVideoId && video && !video.paused && !video.ended);
    const meta = this.hooks.getTelemetryMeta();
    const resolvedCategory = meta.category?.trim() || this.hooks.getCategory?.()?.trim() || '';
    const scopeId = this.hooks.getScopeId();
    const catRule =
      resolvedCategory && getChannelMode(this.settings, scopeId) === 'global'
        ? findCategoryRule(this.settings, resolvedCategory)
        : null;

    return {
      videoId: this.activeVideoId,
      title: meta.title,
      channelId: meta.channelId,
      channelName: meta.channelName,
      status: this.lastStatus,
      speakerWpm: this.lastSpeakerWpm,
      averageVideoWpm:
        this.timeline && this.timeline.averageWpm > 0 ? this.timeline.averageWpm : null,
      appliedRate: this.lastAppliedRate,
      targetWpm: this.getEffectiveSettings().targetWpm,
      timeSavedSec: this.stats.getTimeSavedSec(),
      unsavedDeltaSec: this.stats.getPendingSavedDeltaSec(),
      forecast: this.computeActiveForecast(),
      hasCaptions: this.hasTimeline(),
      isPlaying,
      youtubeTheme: meta.youtubeTheme,
      sourceKind: meta.sourceKind,
      siteOrigin: meta.siteOrigin,
      ...(resolvedCategory ? { category: resolvedCategory } : {}),
      ...(catRule ? { activeCategoryRuleMode: catRule.mode } : {}),
      ...(this.forecast.getVideoTargetWpmOverride() !== null
        ? { videoTargetWpmOverride: this.forecast.getVideoTargetWpmOverride() }
        : {}),
      ...(this.forecast.getFitClamped() ? { fitClamped: this.forecast.getFitClamped() } : {}),
      ...(this.recap.getActiveSnippet() ? { recapSnippet: this.recap.getActiveSnippet() } : {}),
      ...(this.lastPacingCue ? { pacingCue: this.lastPacingCue } : {}),
    };
  }

  public teardown(resetRate = false): void {
    if (this.orphaned) return;
    this.recap.clear();
    this.forecast.reset();
    if (
      resetRate &&
      this.boundVideoEl &&
      this.settings.enabled &&
      !this.manualOverride &&
      !this.isScopeIgnored() &&
      !this.isCategoryIgnored()
    ) {
      this.writePlaybackRate(1.0);
    }
    this.flushStatsDelta(true);
    this.orphaned = true;
    this.lifecycleAbort.abort();
    this.stopTickLoop();
    this.detachVideo();
    this.settingsWriter.dispose();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    this.hooks.onTeardown?.();
    debug('Tore down PlaybackSession cleanly');
  }
}
