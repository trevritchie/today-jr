import { findCategoryRule, getChannelMode } from '../core/channel-settings';
import {
  buildConstantRateForecast,
  buildDurationForecastTable,
  DurationForecastTable,
  queryDurationForecast,
} from '../core/duration-predictor';
import { solveTargetWpmForDuration } from '../core/target-time';
import { extractRecapSnippet } from '../core/transcript-search';
import {
  ControllerStatus,
  DurationForecast,
  FitToTimeResult,
  RuntimeMessage,
  SilenceMode,
  SmartPacingCue,
  TargetTimeClamp,
  TodayJrSettings,
  TranscriptSearchResult,
  TranscriptTimeline,
  UiTheme,
  VideoTelemetry,
} from '../core/types';
import { getExt } from '../shared/browser-api';
import type { PillCallbacks } from './player-pill-dom';

export interface PlaybackSessionActionTarget {
  applyFitToTime: (targetRemainingSec: number) => FitToTimeResult | null;
  clearFitToTime: () => void;
  searchActiveTranscript: (query: string, maxResults?: number) => TranscriptSearchResult;
  seekToTranscriptTime: (timeSec: number) => boolean;
  buildTelemetry: () => VideoTelemetry;
  toggleEnabledOrResume: () => Promise<void>;
  adjustTargetWpm: (deltaWpm: number, immediate?: boolean) => Promise<void>;
  setTargetWpmDirect: (targetWpm: number, immediate?: boolean) => Promise<void>;
  setSilenceMode: (mode: SilenceMode) => Promise<void>;
  triggerSlowRecap: () => boolean;
}

export function createSessionPillCallbacks(session: PlaybackSessionActionTarget): PillCallbacks {
  return {
    onToggleEnabled: () => {
      void session.toggleEnabledOrResume();
    },
    onAdjustWpm: (deltaWpm, immediate = false) => {
      void session.adjustTargetWpm(deltaWpm, immediate);
    },
    onSetTargetWpm: (targetWpm, immediate = false) => {
      void session.setTargetWpmDirect(targetWpm, immediate);
    },
    onSelectSilenceMode: (mode) => {
      void session.setSilenceMode(mode);
    },
    onTriggerSlowRecap: () => {
      session.triggerSlowRecap();
    },
    onApplyFitToTime: (targetRemainingSec) => session.applyFitToTime(targetRemainingSec),
    onClearFitToTime: () => {
      session.clearFitToTime();
    },
    onSearchTranscript: (query, maxResults) => session.searchActiveTranscript(query, maxResults),
    onSeekToTime: (timeSec) => session.seekToTranscriptTime(timeSec),
  };
}

export interface SlowRecapPlan {
  targetSec: number;
  returnAtSec: number;
  recapRate: number;
  recapSnippet: string | null;
  toastTitle: string;
  toastOptions?: { quote: string; durationMs: number };
}

/**
 * Dispatches an extension runtime message asynchronously while tearing down cleanly if
 * the extension context has been invalidated (e.g., update or reload).
 */
export function postRuntimeMessageSafe(
  message: RuntimeMessage,
  isContextValid: () => boolean,
  onInvalidated: () => void,
): void {
  void (async () => {
    try {
      await getExt().runtime.sendMessage(message);
    } catch (err) {
      if (!isContextValid() || String(err).includes('context invalidated')) {
        onInvalidated();
      }
    }
  })();
}

/**
 * Computes recap seek targets, contextual caption snippet, and toast duration cleanly.
 */
export function buildSlowRecapPlan(params: {
  timeline: TranscriptTimeline | null;
  currentTimeSec: number;
  backSec: number;
  returnAtSec: number;
  recapRate: number;
}): SlowRecapPlan {
  const { timeline, currentTimeSec, backSec, returnAtSec, recapRate } = params;
  const targetSec = Math.max(0, currentTimeSec - backSec);
  const recapSnippet = extractRecapSnippet(timeline, targetSec, returnAtSec);
  const wallMs = Math.max(
    3200,
    Math.min(9000, Math.round(((returnAtSec - targetSec) / Math.max(0.5, recapRate)) * 1000)),
  );
  const toastTitle = `Recap ${backSec}s · ${recapRate.toFixed(2)}×`;

  return {
    targetSec,
    returnAtSec,
    recapRate,
    recapSnippet,
    toastTitle,
    ...(recapSnippet ? { toastOptions: { quote: recapSnippet, durationMs: wallMs } } : {}),
  };
}

/**
 * Routes Fit-to-Time and Transcript Search runtime messages to an active `PlaybackSession`.
 */
export function handleSessionActionMessage(
  session: PlaybackSessionActionTarget,
  message: RuntimeMessage,
  sendResponse: (response?: unknown) => void,
): boolean {
  if (message.type === 'TJ_FIT_TO_TIME') {
    const fitResult = session.applyFitToTime(message.targetRemainingSec);
    sendResponse({
      ok: Boolean(fitResult),
      fitResult,
      telemetry: session.buildTelemetry(),
    });
    return true;
  }

  if (message.type === 'TJ_CLEAR_FIT_TO_TIME') {
    session.clearFitToTime();
    sendResponse({ ok: true, telemetry: session.buildTelemetry() });
    return true;
  }

  if (message.type === 'TJ_SEARCH_TRANSCRIPT') {
    sendResponse({
      result: session.searchActiveTranscript(message.query, message.maxResults),
    });
    return true;
  }

  if (message.type === 'TJ_SEEK_VIDEO') {
    const ok = session.seekToTranscriptTime(message.timeSec);
    sendResponse({ ok, telemetry: session.buildTelemetry() });
    return true;
  }

  return false;
}

export interface ForecastCacheState {
  table: DurationForecastTable | null;
  cacheKey: string;
}

export function computeSessionForecast(params: {
  activeVideoId: string | null;
  video: HTMLVideoElement | null;
  timeline: TranscriptTimeline | null;
  manualOverride: boolean;
  effective: TodayJrSettings;
  cache: ForecastCacheState;
}): DurationForecast | null {
  const { activeVideoId, video, timeline, manualOverride, effective, cache } = params;
  if (!activeVideoId || !video || !Number.isFinite(video.duration) || video.duration <= 0) {
    return null;
  }
  if (manualOverride) {
    return buildConstantRateForecast(video.duration, video.currentTime, video.playbackRate);
  }
  if (!timeline || timeline.words.length === 0) {
    return buildConstantRateForecast(video.duration, video.currentTime, effective.fallbackSpeed);
  }

  const nextKey = [
    activeVideoId,
    Math.round(video.duration),
    timeline.words.length,
    effective.targetWpm,
    effective.minSpeed,
    effective.maxSpeed,
    effective.silenceMode,
    effective.silenceBoostSpeed,
    effective.autoSkipMusic ? '1' : '0',
    effective.fallbackSpeed,
    effective.responsiveness,
    effective.discountFillers ? '1' : '0',
    effective.easeTechnicalDensity ? '1' : '0',
  ].join('|');

  if (!cache.table || cache.cacheKey !== nextKey) {
    cache.table = buildDurationForecastTable(timeline, video.duration, effective);
    cache.cacheKey = nextKey;
  }

  return cache.table ? queryDurationForecast(cache.table, video.currentTime) : null;
}

export function assembleSessionTelemetry(params: {
  activeVideoId: string | null;
  video: HTMLVideoElement | null;
  settings: TodayJrSettings;
  scopeId: string | null | undefined;
  categoryHint: string | null | undefined;
  meta: {
    title: string;
    channelId: string;
    channelName: string;
    youtubeTheme?: UiTheme;
    sourceKind?: 'youtube' | 'generic';
    siteOrigin?: string;
    category?: string;
  };
  status: ControllerStatus;
  speakerWpm: number | null;
  timeline: TranscriptTimeline | null;
  appliedRate: number;
  effectiveTargetWpm: number;
  timeSavedSec: number;
  unsavedDeltaSec: number;
  forecast: DurationForecast | null;
  videoTargetWpmOverride: number | null;
  fitClamped: TargetTimeClamp;
  recapSnippet: string | null;
  pacingCue?: SmartPacingCue;
}): VideoTelemetry {
  const {
    activeVideoId,
    video,
    settings,
    scopeId,
    categoryHint,
    meta,
    status,
    speakerWpm,
    timeline,
    appliedRate,
    effectiveTargetWpm,
    timeSavedSec,
    unsavedDeltaSec,
    forecast,
    videoTargetWpmOverride,
    fitClamped,
    recapSnippet,
    pacingCue,
  } = params;

  const category = (meta.category ?? categoryHint ?? '').trim();
  const isGlobalScope = getChannelMode(settings, scopeId) === 'global';
  const matchedCatRule = isGlobalScope && category ? findCategoryRule(settings, category) : null;

  return {
    videoId: activeVideoId,
    title: meta.title,
    channelId: meta.channelId,
    channelName: meta.channelName,
    status,
    speakerWpm,
    averageVideoWpm: timeline?.averageWpm ?? null,
    appliedRate,
    targetWpm: effectiveTargetWpm,
    timeSavedSec,
    unsavedDeltaSec,
    forecast,
    hasCaptions: Boolean(timeline && timeline.words.length > 0),
    isPlaying: Boolean(video && !video.paused && !video.ended),
    ...(meta.youtubeTheme !== undefined ? { youtubeTheme: meta.youtubeTheme } : {}),
    ...(meta.sourceKind !== undefined ? { sourceKind: meta.sourceKind } : {}),
    ...(meta.siteOrigin !== undefined ? { siteOrigin: meta.siteOrigin } : {}),
    ...(category ? { category } : {}),
    ...(matchedCatRule ? { activeCategoryRuleMode: matchedCatRule.mode } : {}),
    ...(videoTargetWpmOverride !== null ? { videoTargetWpmOverride, fitClamped } : {}),
    ...(recapSnippet ? { recapSnippet } : {}),
    ...(pacingCue ? { pacingCue } : {}),
  };
}

export function solveFitForSession(
  timeline: TranscriptTimeline | null,
  video: HTMLVideoElement | null,
  baseSettings: TodayJrSettings,
  desiredRemainingWallSec: number,
): FitToTimeResult | null {
  if (!video || !timeline || timeline.words.length === 0) return null;
  if (!Number.isFinite(video.duration) || video.duration <= 0) return null;
  return solveTargetWpmForDuration(
    timeline,
    video.duration,
    video.currentTime,
    baseSettings,
    desiredRemainingWallSec,
  );
}

export interface FixedTickOutcome {
  status: ControllerStatus;
  rate: number;
  writeRate: boolean;
  clearRecap: boolean;
}

export function resolveFixedTickState(params: {
  enabled: boolean;
  bypass: string | null;
  scopeIgnored: boolean;
  categoryIgnored: boolean;
  videoRate: number;
}): FixedTickOutcome | 'speedmaster' | null {
  const { enabled, bypass, scopeIgnored, categoryIgnored, videoRate } = params;
  if (!enabled) {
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
  if (scopeIgnored) {
    return { status: 'channel_ignored', rate: 1.0, writeRate: true, clearRecap: true };
  }
  if (categoryIgnored) {
    return { status: 'category_ignored', rate: 1.0, writeRate: true, clearRecap: true };
  }
  if (bypass === 'music_bypass') {
    return { status: 'music_bypass', rate: 1.0, writeRate: true, clearRecap: false };
  }
  return null;
}

export function isSessionActiveForSpeechControl(params: {
  enabled: boolean;
  scopeIgnored: boolean;
  categoryIgnored: boolean;
  bypass: string | null;
}): boolean {
  const { enabled, scopeIgnored, categoryIgnored, bypass } = params;
  return (
    enabled &&
    !scopeIgnored &&
    !categoryIgnored &&
    bypass !== 'ad_bypass' &&
    bypass !== 'speedmaster' &&
    bypass !== 'music_bypass' &&
    bypass !== 'live'
  );
}

export function attachSessionLifecycleListeners(
  signal: AbortSignal,
  onFlushPageHide: () => void,
  onFlushHidden: () => void,
): void {
  window.addEventListener('pagehide', onFlushPageHide, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') {
        onFlushHidden();
      }
    },
    { signal },
  );
}

export function prepareStatsFlushPayload(params: {
  force: boolean;
  pendingWatchedDeltaSec: number;
  pendingSavedDeltaSec: number;
  watchedCurrentVideoWallSec: number;
  countedCurrentVideo: boolean;
}): {
  message: Extract<RuntimeMessage, { type: 'TJ_RECORD_TIME_SAVED' }>;
  nextCounted: boolean;
} | null {
  const {
    force,
    pendingWatchedDeltaSec,
    pendingSavedDeltaSec,
    watchedCurrentVideoWallSec,
    countedCurrentVideo,
  } = params;
  if (!force && pendingWatchedDeltaSec < 15 && Math.abs(pendingSavedDeltaSec) < 5) {
    return null;
  }
  if (pendingWatchedDeltaSec <= 0 && Math.abs(pendingSavedDeltaSec) < 0.05) {
    return null;
  }
  const isNewVideo = !countedCurrentVideo && watchedCurrentVideoWallSec >= 10;
  return {
    message: {
      type: 'TJ_RECORD_TIME_SAVED',
      deltaSavedSec: pendingSavedDeltaSec,
      deltaWatchedWallSec: pendingWatchedDeltaSec,
      isNewVideo,
    },
    nextCounted: countedCurrentVideo || isNewVideo,
  };
}

export function shouldRewindOnPauseResume(params: {
  enabled: boolean;
  rewindOnResume: boolean;
  hasRecap: boolean;
  scopeIgnored: boolean;
  categoryIgnored: boolean;
  manualOverride: boolean;
  bypass: string | null;
  pausedAtWallMs: number | null;
  pauseThresholdMs: number;
  videoEnded: boolean;
  currentTimeSec: number;
}): boolean {
  const p = params;
  return (
    p.enabled &&
    p.rewindOnResume &&
    !p.hasRecap &&
    !p.scopeIgnored &&
    !p.categoryIgnored &&
    !p.manualOverride &&
    p.bypass !== 'ad_bypass' &&
    p.bypass !== 'live' &&
    p.pausedAtWallMs !== null &&
    Date.now() - p.pausedAtWallMs >= p.pauseThresholdMs &&
    !p.videoEnded &&
    Number.isFinite(p.currentTimeSec) &&
    p.currentTimeSec > 2.0
  );
}
