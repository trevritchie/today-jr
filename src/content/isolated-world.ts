import {
  getChannelMode,
  resolveEffectiveSettings,
  setChannelControlMode,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import { SpeedController } from '../core/speed-controller';
import { parseJson3Transcript } from '../core/transcript-parser';
import {
  CaptionTrackInfo,
  ControllerStatus,
  DEFAULT_SETTINGS,
  MainWorldVideoMeta,
  RuntimeMessage,
  SilenceMode,
  TodayJrSettings,
  TranscriptTimeline,
  UiTheme,
  VideoTelemetry,
} from '../core/types';
import { debug } from '../shared/log';
import {
  createSettingsWriter,
  loadSettings,
  onSettingsChanged,
} from '../shared/settings-store';
import { buildPillStateFromSettings, isEditableEventTarget, PlayerPill } from './player-pill';

const MAIN_SOURCE = 'today-jr-main';
const ISOLATED_SOURCE = 'today-jr-isolated';
const TICK_INTERVAL_MS = 250;

let settings: TodayJrSettings = { ...DEFAULT_SETTINGS };
const settingsWriter = createSettingsWriter({ throttleMs: 1000 });
const controller = new SpeedController(settings);
let orphaned = false;
let unsubscribeSettings: (() => void) | null = null;

let activeVideoId: string | null = null;
let videoMeta: MainWorldVideoMeta | null = null;
let timeline: TranscriptTimeline | null = null;
let boundVideoEl: HTMLVideoElement | null = null;
let tickIntervalId: number | null = null;
let lastTickWallMs = 0;

let manualOverride = false;
let isInternalRateWrite = false;
let lastWrittenRate = 1.0;
let lastStatus: ControllerStatus = 'idle';
let lastSpeakerWpm: number | null = null;
let lastAppliedRate = 1.0;
let timeSavedSec = 0;
let lastBadgeKey = '';
let loadGeneration = 0;

const pill = new PlayerPill({
  onToggleEnabled: () => {
    void toggleEnabledOrResume();
  },
  onAdjustWpm: (deltaWpm) => {
    void adjustTargetWpm(deltaWpm);
  },
  onSetTargetWpm: (targetWpm) => {
    void setTargetWpmDirect(targetWpm);
  },
  onSelectSilenceMode: (mode) => {
    void setSilenceMode(mode);
  },
  onToggleIgnoreChannel: () => {
    void toggleIgnoreCurrentChannel();
  },
});

function getWatchVideoId(): string | null {
  if (window.location.pathname !== '/watch') return null;
  const v = new URLSearchParams(window.location.search).get('v');
  return v && v.trim() ? v.trim() : null;
}

function isAdShowing(): boolean {
  const player = document.getElementById('movie_player');
  if (!player) return false;
  return (
    player.classList.contains('ad-showing') ||
    player.classList.contains('ad-interrupting')
  );
}

function isSpeedmasterActive(): boolean {
  const player = document.getElementById('movie_player');
  if (player?.classList.contains('ytp-speedmaster-active')) return true;
  const overlay = document.querySelector('#movie_player .ytp-speedmaster-overlay');
  if (overlay instanceof HTMLElement) {
    const style = window.getComputedStyle(overlay);
    if (style.display !== 'none' && style.visibility !== 'hidden' && overlay.offsetParent !== null) {
      return true;
    }
  }
  return false;
}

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
  try {
    video.preservesPitch = true;
    if (Math.abs(video.playbackRate - rate) < 0.005) {
      lastWrittenRate = video.playbackRate;
      return;
    }
    isInternalRateWrite = true;
    lastWrittenRate = rate;
    video.playbackRate = rate;
  } finally {
    // Allow synchronous ratechange event to read isInternalRateWrite=true before clearing
    queueMicrotask(() => {
      isInternalRateWrite = false;
    });
  }
}

function isContextValid(): boolean {
  if (orphaned) return false;
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function teardownOrphanedScript(): void {
  if (orphaned) return;
  orphaned = true;
  stopTickLoop();
  detachVideoListeners();
  settingsWriter.dispose();
  unsubscribeSettings?.();
  unsubscribeSettings = null;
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

async function adjustTargetWpm(deltaWpm: number): Promise<void> {
  const effective = getEffectiveSettings();
  const nextWpm = Math.max(80, Math.min(450, effective.targetWpm + deltaWpm));
  persistSettings(
    updateScopedPaceSettings(settings, videoMeta?.channelId, { targetWpm: nextWpm }),
    false,
  );
  const sign = deltaWpm > 0 ? '+' : '−';
  pill.showToast(`${sign}${Math.abs(deltaWpm)} wpm`);
  runSingleTick(true);
  syncUiAndBadge();
}

async function setTargetWpmDirect(targetWpm: number): Promise<void> {
  const nextWpm = Math.max(80, Math.min(450, Math.round(targetWpm)));
  persistSettings(
    updateScopedPaceSettings(settings, videoMeta?.channelId, { targetWpm: nextWpm }),
    false,
  );
  runSingleTick(true);
  syncUiAndBadge();
}

async function setSilenceMode(mode: SilenceMode): Promise<void> {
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

async function toggleIgnoreCurrentChannel(): Promise<void> {
  if (!videoMeta?.channelId) return;
  const isOff = getChannelMode(settings, videoMeta.channelId) === 'off';
  persistSettings(
    setChannelControlMode(
      settings,
      videoMeta.channelId,
      videoMeta.channelName || videoMeta.channelId,
      isOff ? 'global' : 'off',
    ),
    true,
  );
  pill.showToast(isOff ? 'Channel resumed' : `Off for ${videoMeta.channelName || 'channel'}`);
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
  if (!activeVideoId) {
    sendBadgeUpdate('', false);
    return;
  }

  pill.ensureMounted();
  pill.update(
    buildPillStateFromSettings(
      getEffectiveSettings(),
      lastStatus,
      lastSpeakerWpm,
      lastAppliedRate,
      videoMeta?.channelId ?? '',
      videoMeta?.channelName ?? '',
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

  if (lastStatus === 'channel_ignored' || lastStatus === 'music_bypass' || lastStatus === 'ad_bypass') {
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
      timeSavedSec += dtWallSec * (result.appliedRate - 1.0);
    }

    syncUiAndBadge();
  } catch (err) {
    debug('Tick failed cleanly:', err);
  }
}

function startTickLoop(): void {
  if (tickIntervalId !== null) return;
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
  const video = document.querySelector('#movie_player video.html5-main-video') as HTMLVideoElement | null;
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
  lastTickWallMs = performance.now();
  startTickLoop();
  runSingleTick(true);
}

function onVideoPause(): void {
  lastTickWallMs = performance.now();
  syncUiAndBadge();
}

function onVideoSeeked(): void {
  if (!boundVideoEl) return;
  runSingleTick(true);
}

function onVideoRateChange(): void {
  const video = boundVideoEl;
  if (!video || !activeVideoId) return;
  if (isInternalRateWrite) return;
  if (!settings.enabled || isAdShowing() || isSpeedmasterActive() || isChannelIgnored() || isMusicCategoryBypass()) {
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
  const currentId = getWatchVideoId();
  if (currentId && currentId !== activeVideoId) {
    void initializeWatchVideo(currentId);
  }
}

function postToMainAndWait<T>(
  requestType: string,
  responseType: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
): Promise<T | null> {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;

    const cleanup = (timer: number) => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMsg);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve(null);
    }, timeoutMs);

    function onMsg(event: MessageEvent): void {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; type?: string; requestId?: string } | undefined;
      if (!data || data.source !== MAIN_SOURCE || data.type !== responseType || data.requestId !== requestId) {
        return;
      }
      if (settled) return;
      settled = true;
      cleanup(timer);
      resolve(data as T);
    }

    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        source: ISOLATED_SOURCE,
        type: requestType,
        requestId,
        ...payload,
      },
      window.location.origin,
    );
  });
}

function toJson3Url(rawUrl: string): string {
  const url = new URL(rawUrl, 'https://www.youtube.com');
  url.searchParams.set('fmt', 'json3');
  return url.toString();
}

function pickBestCaptionTrack(
  tracks: CaptionTrackInfo[],
  activeCaptionLang: string | null,
): CaptionTrackInfo | null {
  if (tracks.length === 0) return null;

  const browserLang = (navigator.language || 'en').split('-')[0].toLowerCase();
  const preferredLangs = Array.from(
    new Set(
      [activeCaptionLang, browserLang, 'en']
        .filter((l): l is string => Boolean(l && l.trim()))
        .map((l) => l.toLowerCase()),
    ),
  );

  for (const lang of preferredLangs) {
    const matching = tracks.filter((t) => t.languageCode.toLowerCase().startsWith(lang));
    if (matching.length > 0) {
      // Prefer auto-generated tracks for word-level timestamps (tOffsetMs)
      const asr = matching.find((t) => t.kind === 'asr');
      return asr ?? matching[0];
    }
  }

  return tracks.find((t) => t.kind === 'asr') ?? tracks[0];
}

async function fetchJson3Payload(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(toJson3Url(url), { credentials: 'include' });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || !text.trim().startsWith('{')) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function loadCaptionsWithFallback(
  meta: MainWorldVideoMeta,
  capturedPayload: unknown | null,
): Promise<{ timeline: TranscriptTimeline | null }> {
  if (meta.isLive) {
    return { timeline: null };
  }

  const chosenTrack = pickBestCaptionTrack(meta.captionTracks, meta.activeCaptionLang);
  if (!chosenTrack && !meta.signedTimedTextUrl && !capturedPayload) {
    return { timeline: null };
  }

  let json3Payload = capturedPayload;

  if (!json3Payload && meta.signedTimedTextUrl) {
    json3Payload = await fetchJson3Payload(meta.signedTimedTextUrl);
  }

  if (!json3Payload && chosenTrack) {
    json3Payload = await fetchJson3Payload(chosenTrack.baseUrl);
  }

  // Fallback: temporarily warm YouTube's caption module while hiding on-screen caption UI
  if (!json3Payload && chosenTrack) {
    const captionContainer = document.querySelector('#movie_player .ytp-caption-window-container') as HTMLElement | null;
    const prevDisplay = captionContainer?.style.display ?? '';
    if (captionContainer) {
      captionContainer.style.display = 'none';
    }

    try {
      const warmed = await postToMainAndWait<{
        signedTimedTextUrl: string | null;
        capturedPayload: unknown | null;
      }>(
        'WARM_CAPTIONS',
        'WARM_CAPTIONS_RESULT',
        { expectedVideoId: meta.videoId, languageCode: chosenTrack.languageCode },
        2600,
      );

      if (warmed?.capturedPayload) {
        json3Payload = warmed.capturedPayload;
      } else if (warmed?.signedTimedTextUrl) {
        json3Payload = await fetchJson3Payload(warmed.signedTimedTextUrl);
      }
    } finally {
      if (captionContainer) {
        captionContainer.style.display = prevDisplay;
      }
    }
  }

  if (!json3Payload) {
    return { timeline: null };
  }

  const parsed = parseJson3Transcript(json3Payload, {
    videoId: meta.videoId,
    languageCode: chosenTrack?.languageCode ?? 'en',
    isAutoGenerated: chosenTrack?.kind === 'asr',
  });

  return { timeline: parsed.words.length > 0 ? parsed : null };
}

async function queryMetaWithRetries(videoId: string): Promise<{
  meta: MainWorldVideoMeta | null;
  capturedPayload: unknown | null;
}> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const res = await postToMainAndWait<{
      meta: MainWorldVideoMeta | null;
      capturedPayload: unknown | null;
    }>('QUERY_VIDEO_META', 'VIDEO_META_RESULT', { expectedVideoId: videoId }, 600);

    if (res?.meta && res.meta.videoId === videoId) {
      return res;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { meta: null, capturedPayload: null };
}

function resetVideoState(): void {
  stopTickLoop();
  activeVideoId = null;
  videoMeta = null;
  timeline = null;
  manualOverride = false;
  lastStatus = 'idle';
  lastSpeakerWpm = null;
  lastAppliedRate = 1.0;
  timeSavedSec = 0;
  controller.setTimeline(null);
  controller.reset();
}

async function initializeWatchVideo(videoId: string): Promise<void> {
  const gen = ++loadGeneration;
  resetVideoState();
  activeVideoId = videoId;

  bindVideoElement();
  pill.ensureMounted();
  syncUiAndBadge();

  const { meta, capturedPayload } = await queryMetaWithRetries(videoId);
  if (gen !== loadGeneration || getWatchVideoId() !== videoId) return;

  videoMeta = meta;
  controller.setSettings(getEffectiveSettings());
  bindVideoElement();
  pill.ensureMounted();

  if (meta) {
    const { timeline: parsedTimeline } = await loadCaptionsWithFallback(meta, capturedPayload);
    if (gen !== loadGeneration || getWatchVideoId() !== videoId) return;

    timeline = parsedTimeline;
    controller.setTimeline(parsedTimeline);
  }

  if (boundVideoEl && !boundVideoEl.paused && !boundVideoEl.ended) {
    startTickLoop();
  }
  runSingleTick(true);
}

function handleNavigation(): void {
  const videoId = getWatchVideoId();
  if (!videoId) {
    loadGeneration += 1;
    if (boundVideoEl && settings.enabled && !manualOverride && !isAdShowing()) {
      writePlaybackRate(1.0);
    }
    resetVideoState();
    pill.destroy();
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

function detectYouTubeTheme(): UiTheme {
  return document.documentElement.hasAttribute('dark') ? 'dark' : 'light';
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
    hasCaptions: Boolean(timeline && timeline.words.length > 0),
    isPlaying: Boolean(boundVideoEl && !boundVideoEl.paused && !boundVideoEl.ended),
    youtubeTheme: detectYouTubeTheme(),
  };
}

function registerRuntimeListeners(): void {
  chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return false;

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

    if (message.type === 'TJ_TOGGLE_CHANNEL_IGNORE') {
      void (async () => {
        await toggleIgnoreCurrentChannel();
        sendResponse({ telemetry: buildTelemetry(), settings });
      })();
      return true;
    }

    return false;
  });

  unsubscribeSettings = onSettingsChanged((merged) => {
    if (!isContextValid()) {
      teardownOrphanedScript();
      return;
    }
    settings = merged;
    controller.setSettings(getEffectiveSettings());
    if (!settings.enabled && boundVideoEl && !isAdShowing() && !manualOverride) {
      writePlaybackRate(1.0);
      lastAppliedRate = 1.0;
      lastStatus = 'disabled';
    } else if (activeVideoId) {
      runSingleTick(true);
    }
    syncUiAndBadge();
  });

  window.addEventListener('pagehide', () => {
    void settingsWriter.flush();
  });

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as
      | { source?: string; type?: string; videoId?: string; payload?: unknown }
      | undefined;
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
  });

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (!activeVideoId || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (isEditableEventTarget(event.target)) return;

    if (event.code === 'KeyJ') {
      event.preventDefault();
      void toggleEnabledOrResume();
    } else if (event.code === 'ArrowUp') {
      event.preventDefault();
      void adjustTargetWpm(10);
    } else if (event.code === 'ArrowDown') {
      event.preventDefault();
      void adjustTargetWpm(-10);
    }
  });

  document.addEventListener('yt-navigate-start', () => {
    loadGeneration += 1;
    resetVideoState();
  });

  document.addEventListener('yt-navigate-finish', () => {
    handleNavigation();
  });

  document.addEventListener('yt-page-data-updated', () => {
    handleNavigation();
  });
}

async function bootstrap(): Promise<void> {
  if (!isContextValid()) return;
  try {
    settings = await loadSettings();
    controller.setSettings(getEffectiveSettings());
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }

  registerRuntimeListeners();
  handleNavigation();
}

void bootstrap();
