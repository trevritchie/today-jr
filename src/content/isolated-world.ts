import {
  getChannelMode,
  resolveEffectiveSettings,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import {
  buildConstantRateForecast,
  buildDurationForecastTable,
  DurationForecastTable,
  queryDurationForecast,
} from '../core/duration-predictor';
import { SpeedController } from '../core/speed-controller';
import { parseJson3Transcript } from '../core/transcript-parser';
import {
  ControllerStatus,
  DEFAULT_SETTINGS,
  DurationForecast,
  MainWorldVideoMeta,
  RuntimeMessage,
  SilenceMode,
  TodayJrSettings,
  TranscriptTimeline,
  VideoTelemetry,
} from '../core/types';
import { debug } from '../shared/log';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import { buildPillStateFromSettings, PlayerPill } from './player-pill';
import { loadCaptionsWithFallback, MAIN_SOURCE, queryMetaWithRetries } from './youtube-captions';
import {
  detectYouTubeTheme,
  getWatchVideoId,
  isAdShowing,
  isEditableEventTarget,
  isSpeedmasterActive,
} from './youtube-dom';

const TICK_INTERVAL_MS = 250;

let settings: TodayJrSettings = { ...DEFAULT_SETTINGS };
const settingsWriter = createSettingsWriter({ throttleMs: 1000 });
const controller = new SpeedController(settings);
const lifecycleAbort = new AbortController();
let orphaned = false;
let unsubscribeSettings: (() => void) | null = null;

let activeVideoId: string | null = null;
let videoMeta: MainWorldVideoMeta | null = null;
let timeline: TranscriptTimeline | null = null;
let boundVideoEl: HTMLVideoElement | null = null;
let tickIntervalId: number | null = null;
let lastTickWallMs = 0;

let manualOverride = false;
let lastWrittenRate = 1.0;
let lastStatus: ControllerStatus = 'idle';
let lastSpeakerWpm: number | null = null;
let lastAppliedRate = 1.0;
let timeSavedSec = 0;
let forecastTable: DurationForecastTable | null = null;
let forecastCacheKey = '';
let pendingSavedDeltaSec = 0;
let pendingWatchedDeltaSec = 0;
let watchedCurrentVideoWallSec = 0;
let countedCurrentVideo = false;
let lastBadgeKey = '';
let loadGeneration = 0;

const pill = new PlayerPill({
  onToggleEnabled: () => {
    void toggleEnabledOrResume();
  },
  onAdjustWpm: (deltaWpm, immediate = false) => {
    void adjustTargetWpm(deltaWpm, immediate);
  },
  onSetTargetWpm: (targetWpm, immediate = false) => {
    void setTargetWpmDirect(targetWpm, immediate);
  },
  onSelectSilenceMode: (mode) => {
    void setSilenceMode(mode);
  },
});

function getEffectiveSettings(): TodayJrSettings {
  return resolveEffectiveSettings(settings, videoMeta?.channelId);
}

function isChannelIgnored(): boolean {
  if (!videoMeta?.channelId) return false;
  return getChannelMode(settings, videoMeta.channelId) === 'off';
}

function isMusicCategoryBypass(): boolean {
  return Boolean(getEffectiveSettings().autoSkipMusic && videoMeta?.category === 'Music');
}

function writePlaybackRate(rate: number): void {
  const video = boundVideoEl;
  if (!video) return;
  video.preservesPitch = true;
  if (Math.abs(video.playbackRate - rate) < 0.005) {
    lastWrittenRate = video.playbackRate;
    return;
  }
  video.playbackRate = rate;
  lastWrittenRate = video.playbackRate;
}

function isContextValid(): boolean {
  if (orphaned) return false;
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function computeActiveForecast(): DurationForecast | null {
  const video = boundVideoEl;
  if (
    !activeVideoId ||
    !video ||
    !Number.isFinite(video.duration) ||
    video.duration <= 0 ||
    videoMeta?.isLive ||
    !settings.enabled ||
    isAdShowing() ||
    isChannelIgnored() ||
    isMusicCategoryBypass()
  ) {
    return null;
  }

  if (manualOverride) {
    return buildConstantRateForecast(video.duration, video.currentTime, video.playbackRate);
  }

  const eff = getEffectiveSettings();
  if (!timeline || timeline.words.length === 0) {
    return buildConstantRateForecast(video.duration, video.currentTime, eff.fallbackSpeed);
  }

  const nextKey = [
    activeVideoId,
    Math.round(video.duration),
    timeline.words.length,
    eff.targetWpm,
    eff.minSpeed,
    eff.maxSpeed,
    eff.silenceMode,
    eff.silenceBoostSpeed,
    eff.autoSkipMusic ? '1' : '0',
    eff.fallbackSpeed,
  ].join('|');

  if (!forecastTable || forecastCacheKey !== nextKey) {
    forecastTable = buildDurationForecastTable(timeline, video.duration, eff);
    forecastCacheKey = nextKey;
  }

  return forecastTable ? queryDurationForecast(forecastTable, video.currentTime) : null;
}

function flushStatsDelta(force = false): void {
  if (!isContextValid()) return;
  if (!force && pendingWatchedDeltaSec < 15 && Math.abs(pendingSavedDeltaSec) < 5) {
    return;
  }
  if (pendingWatchedDeltaSec <= 0 && Math.abs(pendingSavedDeltaSec) < 0.05) {
    return;
  }

  const isNewVideo = !countedCurrentVideo && watchedCurrentVideoWallSec >= 10;
  if (isNewVideo) {
    countedCurrentVideo = true;
  }

  const deltaSavedSec = pendingSavedDeltaSec;
  const deltaWatchedWallSec = pendingWatchedDeltaSec;
  pendingSavedDeltaSec = 0;
  pendingWatchedDeltaSec = 0;

  void (async () => {
    try {
      const msg: RuntimeMessage = {
        type: 'TJ_RECORD_TIME_SAVED',
        deltaSavedSec,
        deltaWatchedWallSec,
        isNewVideo,
      };
      await chrome.runtime.sendMessage(msg);
    } catch (err) {
      if (!isContextValid() || String(err).includes('context invalidated')) {
        teardownOrphanedScript();
      }
    }
  })();
}

function teardownOrphanedScript(): void {
  if (orphaned) return;
  flushStatsDelta(true);
  orphaned = true;
  lifecycleAbort.abort();
  stopTickLoop();
  detachVideoListeners();
  settingsWriter.dispose();
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  try {
    chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
  } catch {
    // Context already invalidated
  }
  pill.destroy();
  debug('Extension context invalidated; tore down orphaned content script');
}

function persistSettings(next: TodayJrSettings, immediate = true): void {
  settings = settingsWriter.save(next);
  controller.setSettings(getEffectiveSettings());
  if (immediate) {
    void settingsWriter.flush();
  }
}

async function toggleEnabledOrResume(): Promise<void> {
  if (orphaned) return;
  if (manualOverride && settings.enabled) {
    manualOverride = false;
    pill.showToast('Today Jr! Auto resumed');
    runSingleTick(true);
    return;
  }
  const nextEnabled = !settings.enabled;
  manualOverride = false;
  persistSettings({ ...settings, enabled: nextEnabled }, true);
  pill.showToast(
    nextEnabled ? `Today Jr! On (${getEffectiveSettings().targetWpm} WPM)` : 'Today Jr! Off',
  );
  if (!nextEnabled && !isAdShowing()) {
    writePlaybackRate(1.0);
    lastAppliedRate = 1.0;
    lastStatus = 'disabled';
  } else {
    runSingleTick(true);
  }
  syncUiAndBadge();
}

async function adjustTargetWpm(deltaWpm: number, immediate = false): Promise<void> {
  if (orphaned) return;
  const effective = getEffectiveSettings();
  const nextWpm = Math.max(80, Math.min(450, effective.targetWpm + deltaWpm));
  persistSettings(
    updateScopedPaceSettings(settings, videoMeta?.channelId, { targetWpm: nextWpm }),
    immediate,
  );
  const sign = deltaWpm > 0 ? '+' : '−';
  pill.showToast(`${sign}${Math.abs(deltaWpm)} wpm`);
  runSingleTick(true);
  syncUiAndBadge();
}

async function setTargetWpmDirect(targetWpm: number, immediate = false): Promise<void> {
  if (orphaned) return;
  const nextWpm = Math.max(80, Math.min(450, Math.round(targetWpm)));
  persistSettings(
    updateScopedPaceSettings(settings, videoMeta?.channelId, { targetWpm: nextWpm }),
    immediate,
  );
  runSingleTick(true);
  syncUiAndBadge();
}

async function setSilenceMode(mode: SilenceMode): Promise<void> {
  if (orphaned) return;
  persistSettings(
    updateScopedPaceSettings(settings, videoMeta?.channelId, { silenceMode: mode }),
    true,
  );
  const effective = getEffectiveSettings();
  const label =
    mode === 'natural'
      ? 'Natural 1.0×'
      : mode === 'hold'
        ? 'Hold Speed'
        : `Skip Dead Air (${effective.silenceBoostSpeed.toFixed(2)}×)`;
  pill.showToast(`Long Pauses: ${label}`);
  runSingleTick(true);
  syncUiAndBadge();
}

function sendBadgeUpdate(text: string, active: boolean): void {
  if (!isContextValid()) {
    teardownOrphanedScript();
    return;
  }
  const key = `${active ? '1' : '0'}:${text}`;
  if (key === lastBadgeKey) return;
  lastBadgeKey = key;
  void (async () => {
    try {
      const msg: RuntimeMessage = { type: 'TJ_UPDATE_BADGE', text, active };
      await chrome.runtime.sendMessage(msg);
    } catch (err) {
      if (!isContextValid() || String(err).includes('context invalidated')) {
        teardownOrphanedScript();
      }
    }
  })();
}

function syncUiAndBadge(): void {
  if (orphaned) return;
  if (!activeVideoId) {
    sendBadgeUpdate('', false);
    return;
  }

  pill.ensureMounted();
  pill.update(
    buildPillStateFromSettings(
      getEffectiveSettings(),
      lastStatus,
      lastAppliedRate,
      computeActiveForecast(),
    ),
  );

  if (!settings.showToolbarBadge) {
    sendBadgeUpdate('', false);
    return;
  }

  if (!settings.enabled || lastStatus === 'disabled' || lastStatus === 'idle') {
    sendBadgeUpdate('', false);
    return;
  }

  if (
    lastStatus === 'channel_ignored' ||
    lastStatus === 'music_bypass' ||
    lastStatus === 'ad_bypass'
  ) {
    sendBadgeUpdate('1.0', false);
    return;
  }

  const badgeText = lastAppliedRate.toFixed(2).replace(/0$/, '');
  const isActivelyDriving =
    lastStatus === 'speaking' ||
    lastStatus === 'short_pause' ||
    lastStatus === 'silence_hold' ||
    lastStatus === 'silence_boost' ||
    lastStatus === 'pre_brake';
  sendBadgeUpdate(badgeText, isActivelyDriving);
}

function runSingleTick(snapOnSeek = false): void {
  if (!isContextValid()) {
    teardownOrphanedScript();
    return;
  }

  try {
    const video = boundVideoEl;
    if (!activeVideoId || !video) {
      lastStatus = 'idle';
      syncUiAndBadge();
      return;
    }

    const nowMs = performance.now();
    const dtWallSec =
      lastTickWallMs > 0 ? Math.min(1.0, Math.max(0.01, (nowMs - lastTickWallMs) / 1000)) : 0.25;
    lastTickWallMs = nowMs;

    if (!settings.enabled) {
      lastStatus = 'disabled';
      lastSpeakerWpm = null;
      lastAppliedRate = video.playbackRate;
      syncUiAndBadge();
      return;
    }

    if (isAdShowing()) {
      lastStatus = 'ad_bypass';
      lastSpeakerWpm = null;
      lastAppliedRate = video.playbackRate;
      syncUiAndBadge();
      return;
    }

    if (isSpeedmasterActive()) {
      // Let YouTube's hold-for-2x gesture operate untouched
      syncUiAndBadge();
      return;
    }

    if (isChannelIgnored()) {
      lastStatus = 'channel_ignored';
      lastSpeakerWpm = null;
      lastAppliedRate = 1.0;
      writePlaybackRate(1.0);
      syncUiAndBadge();
      return;
    }

    if (isMusicCategoryBypass()) {
      lastStatus = 'music_bypass';
      lastSpeakerWpm = null;
      lastAppliedRate = 1.0;
      writePlaybackRate(1.0);
      syncUiAndBadge();
      return;
    }

    if (manualOverride) {
      lastStatus = 'manual_override';
      lastAppliedRate = video.playbackRate;
      syncUiAndBadge();
      return;
    }

    const result = snapOnSeek
      ? controller.onSeek(video.currentTime)
      : controller.tick(video.currentTime, dtWallSec);

    lastStatus = result.status;
    lastSpeakerWpm = result.speakerWpm;
    lastAppliedRate = result.appliedRate;

    writePlaybackRate(result.appliedRate);

    if (!video.paused && !video.ended && result.status !== 'no_captions') {
      const savedStep = dtWallSec * (result.appliedRate - 1.0);
      timeSavedSec += savedStep;
      pendingSavedDeltaSec += savedStep;
      pendingWatchedDeltaSec += dtWallSec;
      watchedCurrentVideoWallSec += dtWallSec;
      flushStatsDelta(false);
    }

    syncUiAndBadge();
  } catch (err) {
    debug('Tick failed cleanly:', err);
  }
}

function startTickLoop(): void {
  if (orphaned || tickIntervalId !== null) return;
  lastTickWallMs = performance.now();
  tickIntervalId = window.setInterval(() => {
    const video = boundVideoEl;
    if (!video || video.paused || video.ended) {
      lastTickWallMs = performance.now();
      return;
    }
    runSingleTick(false);
  }, TICK_INTERVAL_MS);
}

function stopTickLoop(): void {
  if (tickIntervalId !== null) {
    window.clearInterval(tickIntervalId);
    tickIntervalId = null;
  }
  lastTickWallMs = 0;
}

function bindVideoElement(): HTMLVideoElement | null {
  if (orphaned) return null;
  const video = document.querySelector(
    '#movie_player video.html5-main-video',
  ) as HTMLVideoElement | null;
  if (!video) return null;
  if (video === boundVideoEl) return video;

  detachVideoListeners();
  boundVideoEl = video;

  video.addEventListener('play', onVideoPlay);
  video.addEventListener('pause', onVideoPause);
  video.addEventListener('seeked', onVideoSeeked);
  video.addEventListener('ratechange', onVideoRateChange);
  video.addEventListener('loadedmetadata', onVideoLoadedMetadata);

  return video;
}

function detachVideoListeners(): void {
  if (!boundVideoEl) return;
  boundVideoEl.removeEventListener('play', onVideoPlay);
  boundVideoEl.removeEventListener('pause', onVideoPause);
  boundVideoEl.removeEventListener('seeked', onVideoSeeked);
  boundVideoEl.removeEventListener('ratechange', onVideoRateChange);
  boundVideoEl.removeEventListener('loadedmetadata', onVideoLoadedMetadata);
  boundVideoEl = null;
}

function onVideoPlay(): void {
  if (orphaned) return;
  lastTickWallMs = performance.now();
  startTickLoop();
  runSingleTick(true);
}

function onVideoPause(): void {
  if (orphaned) return;
  lastTickWallMs = performance.now();
  flushStatsDelta(true);
  syncUiAndBadge();
}

function onVideoSeeked(): void {
  if (orphaned || !boundVideoEl) return;
  runSingleTick(true);
}

function onVideoRateChange(): void {
  const video = boundVideoEl;
  if (orphaned || !video || !activeVideoId) return;
  if (
    !settings.enabled ||
    isAdShowing() ||
    isSpeedmasterActive() ||
    isChannelIgnored() ||
    isMusicCategoryBypass()
  ) {
    return;
  }

  if (Math.abs(video.playbackRate - lastWrittenRate) > 0.02) {
    manualOverride = true;
    lastStatus = 'manual_override';
    lastAppliedRate = video.playbackRate;
    syncUiAndBadge();
  }
}

function onVideoLoadedMetadata(): void {
  if (orphaned) return;
  const currentId = getWatchVideoId();
  if (currentId && currentId !== activeVideoId) {
    void initializeWatchVideo(currentId);
    return;
  }
  syncUiAndBadge();
}

function resetVideoState(): void {
  flushStatsDelta(true);
  stopTickLoop();
  activeVideoId = null;
  videoMeta = null;
  timeline = null;
  forecastTable = null;
  forecastCacheKey = '';
  manualOverride = false;
  lastStatus = 'idle';
  lastSpeakerWpm = null;
  lastAppliedRate = 1.0;
  timeSavedSec = 0;
  pendingSavedDeltaSec = 0;
  pendingWatchedDeltaSec = 0;
  watchedCurrentVideoWallSec = 0;
  countedCurrentVideo = false;
  controller.setTimeline(null);
  controller.reset();
}

async function initializeWatchVideo(videoId: string): Promise<void> {
  if (orphaned) return;
  const gen = ++loadGeneration;
  resetVideoState();
  activeVideoId = videoId;

  bindVideoElement();
  pill.ensureMounted();
  syncUiAndBadge();

  const { meta, capturedPayload } = await queryMetaWithRetries(videoId, lifecycleAbort.signal);
  if (orphaned || gen !== loadGeneration || getWatchVideoId() !== videoId) return;

  videoMeta = meta;
  controller.setSettings(getEffectiveSettings());
  bindVideoElement();
  pill.ensureMounted();

  if (meta) {
    const { timeline: parsedTimeline } = await loadCaptionsWithFallback(
      meta,
      capturedPayload,
      lifecycleAbort.signal,
    );
    if (orphaned || gen !== loadGeneration || getWatchVideoId() !== videoId) return;

    timeline = parsedTimeline;
    controller.setTimeline(parsedTimeline);
  }

  if (boundVideoEl && !boundVideoEl.paused && !boundVideoEl.ended) {
    startTickLoop();
  }
  runSingleTick(true);
}

function handleNavigation(): void {
  if (orphaned) return;
  const videoId = getWatchVideoId();
  if (!videoId) {
    loadGeneration += 1;
    if (boundVideoEl && settings.enabled && !manualOverride && !isAdShowing()) {
      writePlaybackRate(1.0);
    }
    resetVideoState();
    pill.unmount();
    sendBadgeUpdate('', false);
    return;
  }

  if (videoId !== activeVideoId) {
    void initializeWatchVideo(videoId);
  } else {
    bindVideoElement();
    pill.ensureMounted();
    syncUiAndBadge();
  }
}

function buildTelemetry(): VideoTelemetry {
  return {
    videoId: activeVideoId,
    title: videoMeta?.title ?? '',
    channelId: videoMeta?.channelId ?? '',
    channelName: videoMeta?.channelName ?? '',
    status: lastStatus,
    speakerWpm: lastSpeakerWpm,
    averageVideoWpm: timeline?.averageWpm ?? null,
    appliedRate: lastAppliedRate,
    targetWpm: getEffectiveSettings().targetWpm,
    timeSavedSec,
    unsavedDeltaSec: pendingSavedDeltaSec,
    forecast: computeActiveForecast(),
    hasCaptions: Boolean(timeline && timeline.words.length > 0),
    isPlaying: Boolean(boundVideoEl && !boundVideoEl.paused && !boundVideoEl.ended),
    youtubeTheme: detectYouTubeTheme(),
  };
}

function handleRuntimeMessage(
  message: RuntimeMessage,
  _sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
): boolean {
  if (orphaned || !message || typeof message.type !== 'string') return false;

  if (message.type === 'TJ_GET_TELEMETRY') {
    sendResponse({ telemetry: buildTelemetry(), settings });
    return false;
  }

  if (message.type === 'TJ_CLEAR_MANUAL_OVERRIDE') {
    manualOverride = false;
    runSingleTick(true);
    sendResponse({ telemetry: buildTelemetry() });
    return false;
  }

  if (message.type === 'TJ_COMMAND') {
    if (activeVideoId && !isEditableEventTarget(document.activeElement)) {
      if (message.command === 'toggle-enabled') {
        void toggleEnabledOrResume();
      } else if (message.command === 'increase-wpm') {
        void adjustTargetWpm(10, true);
      } else if (message.command === 'decrease-wpm') {
        void adjustTargetWpm(-10, true);
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
}

function registerRuntimeListeners(): void {
  const { signal } = lifecycleAbort;

  chrome.runtime.onMessage.addListener(handleRuntimeMessage);

  unsubscribeSettings = onSettingsChanged((merged) => {
    if (!isContextValid()) {
      teardownOrphanedScript();
      return;
    }
    if (settingsWriter.hasPending() || settingsWriter.matchesLastWritten(merged)) {
      return;
    }
    const wasEnabled = settings.enabled;
    settingsWriter.syncObserved(merged);
    settings = merged;
    controller.setSettings(getEffectiveSettings());

    if (!merged.enabled) {
      if (wasEnabled || manualOverride) {
        manualOverride = false;
        if (boundVideoEl && !isAdShowing()) {
          writePlaybackRate(1.0);
        }
      }
      lastAppliedRate = boundVideoEl ? boundVideoEl.playbackRate : 1.0;
      lastStatus = 'disabled';
    } else if (activeVideoId) {
      runSingleTick(true);
    }
    syncUiAndBadge();
  });

  window.addEventListener(
    'pagehide',
    () => {
      flushStatsDelta(true);
      void settingsWriter.flush();
    },
    { signal },
  );

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') {
        flushStatsDelta(true);
      }
    },
    { signal },
  );

  window.addEventListener(
    'message',
    (event: MessageEvent) => {
      if (orphaned || event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as
        { source?: string; type?: string; videoId?: string; payload?: unknown } | undefined;
      if (!data || data.source !== MAIN_SOURCE || data.type !== 'TIMEDTEXT_CAPTURED') return;
      if (!activeVideoId || data.videoId !== activeVideoId || !data.payload) return;
      if (timeline && timeline.words.length > 0) return;

      const parsed = parseJson3Transcript(data.payload, {
        videoId: activeVideoId,
        languageCode: videoMeta?.activeCaptionLang ?? 'en',
      });
      if (parsed.words.length > 0) {
        timeline = parsed;
        controller.setTimeline(parsed);
        runSingleTick(true);
      }
    },
    { signal },
  );

  document.addEventListener(
    'yt-navigate-start',
    () => {
      if (orphaned) return;
      loadGeneration += 1;
      resetVideoState();
    },
    { signal },
  );

  document.addEventListener(
    'yt-navigate-finish',
    () => {
      handleNavigation();
    },
    { signal },
  );

  document.addEventListener(
    'yt-page-data-updated',
    () => {
      handleNavigation();
    },
    { signal },
  );
}

async function bootstrap(): Promise<void> {
  if (!isContextValid()) return;
  try {
    settings = await loadSettings();
    settingsWriter.syncObserved(settings);
    controller.setSettings(getEffectiveSettings());
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }

  registerRuntimeListeners();
  handleNavigation();
}

void bootstrap();
