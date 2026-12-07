import {
  findCategoryRule,
  getChannelMode,
  resolveEffectiveSettings,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import { formatClockRemaining } from '../core/time-format';
import { computeRecapRate, SlowRecapState } from '../core/recap';
import { SpeedController } from '../core/speed-controller';
import { searchTranscript } from '../core/transcript-search';
import {
  ControllerStatus,
  DEFAULT_SETTINGS,
  DurationForecast,
  FitToTimeResult,
  SilenceMode,
  SmartPacingCue,
  TargetTimeClamp,
  TodayJrCommand,
  TodayJrSettings,
  TranscriptSearchResult,
  TranscriptTimeline,
  UiTheme,
  VideoTelemetry,
} from '../core/types';
import { computeToolbarBadgeState } from '../core/ui-helpers';
import { isExtensionRuntimeAvailable } from '../shared/browser-api';
import { debug } from '../shared/log';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import { buildPillStateFromSettings, PillCallbacks, PillState } from './player-pill';
import {
  assembleSessionTelemetry,
  attachSessionLifecycleListeners,
  buildSlowRecapPlan,
  computeSessionForecast,
  createSessionPillCallbacks,
  ForecastCacheState,
  isSessionActiveForSpeechControl,
  postRuntimeMessageSafe,
  prepareStatsFlushPayload,
  resolveFixedTickState,
  shouldRewindOnPauseResume,
  solveFitForSession,
} from './session-actions';
import { isEditableEventTarget } from './youtube-dom';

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

const TICK_INTERVAL_MS = 250;
const REWIND_PAUSE_THRESHOLD_MS = 10_000;
const REWIND_BACK_SEC = 1.5;

/**
 * Shared MV3 content-script session managing WPM pacing, rate writes, forecast caching,
 * settings sync, stats accumulation, commands, and clean teardown across YouTube & HTML5 sites.
 */
export class PlaybackSession {
  private readonly hooks: PlaybackSessionHooks;
  private readonly settingsWriter = createSettingsWriter({ throttleMs: 1000 });
  private readonly controller = new SpeedController(DEFAULT_SETTINGS);
  private readonly lifecycleAbort = new AbortController();

  private settings: TodayJrSettings = { ...DEFAULT_SETTINGS };
  private orphaned = false;
  private unsubscribeSettings: (() => void) | null = null;

  private activeVideoId: string | null = null;
  private boundVideoEl: HTMLVideoElement | null = null;
  private timeline: TranscriptTimeline | null = null;
  private readonly forecastCache: ForecastCacheState = { table: null, cacheKey: '' };

  private manualOverride = false;
  private lastWrittenRate = 1.0;
  private lastStatus: ControllerStatus = 'idle';
  private lastSpeakerWpm: number | null = null;
  private lastAppliedRate = 1.0;
  private lastPacingCue: SmartPacingCue = null;

  private timeSavedSec = 0;
  private pendingSavedDeltaSec = 0;
  private pendingWatchedDeltaSec = 0;
  private watchedCurrentVideoWallSec = 0;
  private countedCurrentVideo = false;

  private tickIntervalId: number | null = null;
  private lastTickWallMs = 0;
  private pausedAtWallMs: number | null = null;
  private recapState: SlowRecapState | null = null;
  private expectedRecapSeekSec: number | null = null;
  private recapSnippet: string | null = null;
  private videoTargetWpmOverride: number | null = null;
  private fitClamped: TargetTimeClamp = null;
  private lastBadgeKey = '';

  private readonly onPlayBound = (): void => {
    const video = this.boundVideoEl;
    if (this.orphaned || !video) return;
    const pausedAt = this.pausedAtWallMs;
    this.pausedAtWallMs = null;
    if (
      shouldRewindOnPauseResume({
        enabled: this.settings.enabled,
        rewindOnResume: this.settings.rewindOnResume,
        hasRecap: this.recapState !== null,
        scopeIgnored: this.isScopeIgnored(),
        categoryIgnored: this.isCategoryIgnored(),
        manualOverride: this.manualOverride,
        bypass: this.hooks.getBypassState?.() ?? null,
        pausedAtWallMs: pausedAt,
        pauseThresholdMs: REWIND_PAUSE_THRESHOLD_MS,
        videoEnded: video.ended,
        currentTimeSec: video.currentTime,
      })
    ) {
      video.currentTime = Math.max(0, video.currentTime - REWIND_BACK_SEC);
      this.emitToast('Rewound 1.5s');
    }

    this.lastTickWallMs = performance.now();
    this.hooks.onVideoPlay?.(video);
    this.startTickLoop();
    this.runSingleTick(true);
  };

  private readonly onPauseBound = (): void => {
    if (this.orphaned) return;
    this.pausedAtWallMs = this.boundVideoEl && !this.boundVideoEl.ended ? Date.now() : null;
    this.lastTickWallMs = performance.now();
    this.flushStatsDelta(true);
    this.syncUiAndBadge();
  };

  private readonly onSeekedBound = (): void => {
    const video = this.boundVideoEl;
    if (this.orphaned || !video) return;
    this.pausedAtWallMs = null;
    if (this.recapState !== null) {
      if (
        this.expectedRecapSeekSec !== null &&
        Math.abs(video.currentTime - this.expectedRecapSeekSec) <= 1.5
      ) {
        this.expectedRecapSeekSec = null;
      } else {
        this.clearRecapState();
      }
    }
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
      this.clearRecapState();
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
    return isSessionActiveForSpeechControl({
      enabled: this.settings.enabled,
      scopeIgnored: this.isScopeIgnored(),
      categoryIgnored: this.isCategoryIgnored(),
      bypass,
    });
  }

  private getBaseEffectiveSettings(settings: TodayJrSettings = this.settings): TodayJrSettings {
    return resolveEffectiveSettings(settings, this.hooks.getScopeId(), this.hooks.getCategory?.());
  }

  public getEffectiveSettings(): TodayJrSettings {
    const base = this.getBaseEffectiveSettings();
    return this.videoTargetWpmOverride !== null
      ? { ...base, targetWpm: this.videoTargetWpmOverride }
      : base;
  }

  public getVideoTargetWpmOverride(): number | null {
    return this.videoTargetWpmOverride;
  }

  private clearRecapState(): void {
    this.recapState = null;
    this.expectedRecapSeekSec = null;
    this.recapSnippet = null;
  }

  public isScopeIgnored(): boolean {
    const scopeId = this.hooks.getScopeId()?.trim();
    if (!scopeId) return false;
    return getChannelMode(this.settings, scopeId) === 'off';
  }

  public isCategoryIgnored(): boolean {
    const mode = getChannelMode(this.settings, this.hooks.getScopeId());
    if (mode !== 'global') return false;
    const rule = findCategoryRule(this.settings, this.hooks.getCategory?.());
    return rule?.mode === 'off';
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
   * Loads persisted settings, wires cross-context settings listeners, and sets up lifecycle flushes.
   */
  public async init(): Promise<boolean> {
    if (!this.isContextValid()) return false;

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
        this.videoTargetWpmOverride = null;
        this.fitClamped = null;
      }
      this.settingsWriter.syncObserved(merged);
      this.settings = merged;
      this.refreshSettings();

      if (!merged.enabled) {
        this.clearRecapState();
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

    attachSessionLifecycleListeners(
      signal,
      () => {
        this.flushStatsDelta(true);
        void this.settingsWriter.flush();
      },
      () => {
        this.flushStatsDelta(true);
      },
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
    this.setVideoListeners(video, true);

    return video;
  }

  public detachVideo(): void {
    if (!this.boundVideoEl) return;
    this.setVideoListeners(this.boundVideoEl, false);
    this.boundVideoEl = null;
  }

  public setTimeline(nextTimeline: TranscriptTimeline | null, snap = true): void {
    this.timeline = nextTimeline;
    this.forecastCache.table = null;
    this.forecastCache.cacheKey = '';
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
    this.forecastCache.table = null;
    this.forecastCache.cacheKey = '';
    this.manualOverride = false;
    this.pausedAtWallMs = null;
    this.clearRecapState();
    this.videoTargetWpmOverride = null;
    this.fitClamped = null;
    this.lastStatus = 'idle';
    this.lastSpeakerWpm = null;
    this.lastAppliedRate = 1.0;
    this.lastPacingCue = null;
    this.timeSavedSec = 0;
    this.pendingSavedDeltaSec = 0;
    this.pendingWatchedDeltaSec = 0;
    this.watchedCurrentVideoWallSec = 0;
    this.countedCurrentVideo = false;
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
    return computeSessionForecast({
      activeVideoId: this.activeVideoId,
      video: this.boundVideoEl,
      timeline: this.timeline,
      manualOverride: this.manualOverride,
      effective: this.getEffectiveSettings(),
      cache: this.forecastCache,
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

      const fixed = resolveFixedTickState({
        enabled: this.settings.enabled,
        bypass: this.hooks.getBypassState?.() ?? null,
        scopeIgnored: this.isScopeIgnored(),
        categoryIgnored: this.isCategoryIgnored(),
        videoRate: video.playbackRate,
      });
      if (fixed === 'speedmaster') {
        this.syncUiAndBadge();
        return;
      }
      if (fixed) {
        if (fixed.clearRecap) this.clearRecapState();
        this.finishFixedTick(fixed.status, fixed.rate, fixed.writeRate);
        return;
      }

      let snapAfterRecap = snapOnSeek;
      if (this.recapState) {
        if (video.currentTime >= this.recapState.returnAtSec) {
          this.clearRecapState();
          this.emitToast('Auto pace resumed');
          snapAfterRecap = true;
        } else {
          this.writePlaybackRate(this.recapState.recapRate);
          this.lastStatus = 'slow_recap';
          this.lastAppliedRate = this.recapState.recapRate;
          this.lastPacingCue = null;
          this.syncUiAndBadge();
          return;
        }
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

      if (!video.paused && !video.ended && result.status !== 'no_captions') {
        const savedStep = dtWallSec * (result.appliedRate - 1.0);
        this.timeSavedSec += savedStep;
        this.pendingSavedDeltaSec += savedStep;
        this.pendingWatchedDeltaSec += dtWallSec;
        this.watchedCurrentVideoWallSec += dtWallSec;
        this.flushStatsDelta(false);
      }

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
        videoTargetWpmOverride: this.videoTargetWpmOverride,
        fitClamped: this.fitClamped,
        recapSnippet: this.recapState ? this.recapSnippet : null,
      },
    );
    this.hooks.onSyncUi(pillState, this.boundVideoEl, this.activeVideoId);

    if (!this.activeVideoId) {
      this.sendBadgeUpdate('', false);
      return;
    }

    const badge = computeToolbarBadgeState(
      this.settings.showToolbarBadge,
      this.settings.enabled,
      this.lastStatus,
      this.lastAppliedRate,
    );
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
    if (!this.isContextValid()) return;
    const prepared = prepareStatsFlushPayload({
      force,
      pendingWatchedDeltaSec: this.pendingWatchedDeltaSec,
      pendingSavedDeltaSec: this.pendingSavedDeltaSec,
      watchedCurrentVideoWallSec: this.watchedCurrentVideoWallSec,
      countedCurrentVideo: this.countedCurrentVideo,
    });
    if (!prepared) return;

    this.countedCurrentVideo = prepared.nextCounted;
    this.pendingSavedDeltaSec = 0;
    this.pendingWatchedDeltaSec = 0;

    postRuntimeMessageSafe(
      prepared.message,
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
    this.clearRecapState();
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
    this.videoTargetWpmOverride = null;
    this.fitClamped = null;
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
      updateScopedPaceSettings(this.settings, this.hooks.getScopeId(), { silenceMode: mode }),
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

    const backSec = this.settings.recapBackSec;
    const returnAtSec = this.recapState ? this.recapState.returnAtSec : video.currentTime;
    const recapRate = this.recapState
      ? this.recapState.recapRate
      : computeRecapRate(this.lastAppliedRate || video.playbackRate, this.settings.recapSpeed);
    const plan = buildSlowRecapPlan({
      timeline: this.timeline,
      currentTimeSec: video.currentTime,
      backSec,
      returnAtSec,
      recapRate,
    });

    this.manualOverride = false;
    this.pausedAtWallMs = null;
    this.recapState = { returnAtSec: plan.returnAtSec, recapRate: plan.recapRate };
    this.recapSnippet = plan.recapSnippet;
    this.expectedRecapSeekSec =
      Math.abs(video.currentTime - plan.targetSec) > 0.05 ? plan.targetSec : null;
    video.currentTime = plan.targetSec;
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

    const solved = solveFitForSession(
      this.timeline,
      this.boundVideoEl,
      this.getBaseEffectiveSettings(),
      targetRemainingSec,
    );
    if (!solved) return null;

    this.manualOverride = false;
    this.clearRecapState();
    this.videoTargetWpmOverride = solved.targetWpm;
    this.fitClamped = solved.clamped;
    this.refreshSettings();
    this.runSingleTick(true);
    this.syncUiAndBadge();
    this.emitToast(`Fit: ${solved.targetWpm} wpm`);
    return solved;
  }

  public clearFitToTime(): void {
    if (this.orphaned) return;
    this.videoTargetWpmOverride = null;
    this.fitClamped = null;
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
    this.clearRecapState();
    this.pausedAtWallMs = null;
    video.currentTime = nextSec;
    this.runSingleTick(true);
    this.syncUiAndBadge();
    this.emitToast(`Jumped to ${formatClockRemaining(nextSec)}`);
    return true;
  }

  public clearManualOverride(): VideoTelemetry {
    this.manualOverride = false;
    this.clearRecapState();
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
    return assembleSessionTelemetry({
      activeVideoId: this.activeVideoId,
      video: this.boundVideoEl,
      settings: this.settings,
      scopeId: this.hooks.getScopeId(),
      categoryHint: this.hooks.getCategory?.(),
      meta: this.hooks.getTelemetryMeta(),
      status: this.lastStatus,
      speakerWpm: this.lastSpeakerWpm,
      timeline: this.timeline,
      appliedRate: this.lastAppliedRate,
      effectiveTargetWpm: this.getEffectiveSettings().targetWpm,
      timeSavedSec: this.timeSavedSec,
      unsavedDeltaSec: this.pendingSavedDeltaSec,
      forecast: this.computeActiveForecast(),
      videoTargetWpmOverride: this.videoTargetWpmOverride,
      fitClamped: this.fitClamped,
      recapSnippet: this.recapState ? this.recapSnippet : null,
      pacingCue: this.lastPacingCue,
    });
  }

  public teardown(resetRate = false): void {
    if (this.orphaned) return;
    this.clearRecapState();
    this.videoTargetWpmOverride = null;
    this.fitClamped = null;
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
