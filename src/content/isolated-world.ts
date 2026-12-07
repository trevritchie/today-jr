import { parseJson3Transcript } from '../core/transcript-parser';
import { MainWorldVideoMeta, RuntimeMessage } from '../core/types';
import { getExt } from '../shared/browser-api';
import { PlaybackBypassState, PlaybackSession } from './playback-session';
import { PlayerPill } from './player-pill';
import { handleSessionActionMessage } from './session-actions';
import { loadCaptionsWithFallback, MAIN_SOURCE, queryMetaWithRetries } from './youtube-captions';
import {
  detectYouTubeTheme,
  getWatchVideoId,
  isAdShowing,
  isSpeedmasterActive,
  isYouTubeEmbedPage,
} from './youtube-dom';

declare global {
  interface Window {
    __todayJrIsolatedInstalled?: boolean;
  }
}

function startYouTubeIsolatedWorld(): void {
  const isEmbed = isYouTubeEmbedPage();
  const isSubframe = window !== window.top;

  let videoMeta: MainWorldVideoMeta | null = null;
  let loadGeneration = 0;
  let embedActivated = !isEmbed || !isSubframe;
  let hadEmbedPlayback = false;

  function getYouTubeBypassState(): PlaybackBypassState {
    if (isAdShowing()) return 'ad_bypass';
    if (isSpeedmasterActive()) return 'speedmaster';
    if (videoMeta?.isLive) return 'live';
    if (session.getEffectiveSettings().autoSkipMusic && videoMeta?.category === 'Music') {
      return 'music_bypass';
    }
    return null;
  }

  const session: PlaybackSession = new PlaybackSession({
    getScopeId: () => videoMeta?.channelId,
    getCategory: () => videoMeta?.category,
    getTelemetryMeta: () => ({
      title: videoMeta?.title ?? '',
      channelId: videoMeta?.channelId ?? '',
      channelName: videoMeta?.channelName ?? '',
      youtubeTheme: detectYouTubeTheme(),
      sourceKind: 'youtube',
      category: videoMeta?.category ?? '',
    }),
    getBypassState: getYouTubeBypassState,
    canUpdateBadge: () => !isSubframe || session.hasActivePlayback() || hadEmbedPlayback,
    onVideoPlay: () => {
      if (isSubframe) hadEmbedPlayback = true;
    },
    onSyncUi: (pillState, _video, activeVideoId) => {
      if (!activeVideoId) return;
      pill.ensureMounted();
      pill.update(pillState);
    },
    onShowToast: (text, options) => {
      pill.showToast(text, options);
    },
    onLoadedMetadata: (video) => {
      const currentId = getWatchVideoId();
      if (isSubframe && isEmbed) {
        if (!embedActivated && video.readyState >= 1) {
          embedActivated = true;
          void initializeWatchVideo(currentId);
          return;
        }
        if (currentId && currentId !== session.getActiveVideoId()) {
          void initializeWatchVideo(currentId);
          return;
        }
        session.syncUiAndBadge();
        return;
      }

      if (currentId && currentId !== session.getActiveVideoId()) {
        void initializeWatchVideo(currentId);
        return;
      }
      session.syncUiAndBadge();
    },
    onTeardown: () => {
      delete window.__todayJrIsolatedInstalled;
      try {
        getExt().runtime.onMessage.removeListener(handleRuntimeMessage);
      } catch {
        // Context already invalidated
      }
      pill.destroy();
    },
  });

  const pill = new PlayerPill(session.createPillCallbacks());

  function bindYouTubeVideo(): HTMLVideoElement | null {
    const video = document.querySelector(
      '#movie_player video.html5-main-video',
    ) as HTMLVideoElement | null;
    return session.bindVideo(video);
  }

  async function initializeWatchVideo(videoId: string | null): Promise<void> {
    if (session.isOrphaned()) return;
    if (!videoId && !isEmbed) return;

    const gen = ++loadGeneration;
    session.resetVideoState();
    videoMeta = null;
    if (videoId) {
      session.setActiveVideoId(videoId);
    }

    bindYouTubeVideo();
    if (videoId) {
      pill.ensureMounted();
      session.syncUiAndBadge();
    }

    const { meta, capturedPayload } = await queryMetaWithRetries(videoId, session.getSignal());
    if (session.isOrphaned() || gen !== loadGeneration) return;
    if (!isEmbed && getWatchVideoId() !== videoId) return;

    const resolvedId = videoId ?? meta?.videoId ?? null;
    if (!resolvedId) return;
    if (!session.getActiveVideoId()) {
      session.setActiveVideoId(resolvedId);
    }

    videoMeta = meta;
    session.refreshSettings();
    bindYouTubeVideo();
    pill.ensureMounted();

    if (meta) {
      const { timeline } = await loadCaptionsWithFallback(
        meta,
        capturedPayload,
        session.getSignal(),
      );
      if (session.isOrphaned() || gen !== loadGeneration) return;
      if (!isEmbed && getWatchVideoId() !== resolvedId) return;
      session.setTimeline(timeline, false);
    }

    const video = session.getBoundVideo();
    if (video && !video.paused && !video.ended) {
      if (isSubframe) hadEmbedPlayback = true;
      session.startTickLoop();
    }
    session.runSingleTick(true);
  }

  function handleNavigation(): void {
    if (session.isOrphaned()) return;

    const videoId = getWatchVideoId();
    if (!videoId && !isEmbed) {
      loadGeneration += 1;
      const bound = session.getBoundVideo();
      if (bound && session.getSettings().enabled && !session.isManualOverride() && !isAdShowing()) {
        session.writePlaybackRate(1.0);
      }
      session.resetVideoState();
      videoMeta = null;
      pill.unmount();
      session.sendBadgeUpdate('', false);
      return;
    }

    if (isEmbed && isSubframe && !embedActivated) {
      const video = bindYouTubeVideo();
      if (video && (!video.paused || video.readyState >= 2)) {
        embedActivated = true;
        if (!video.paused) hadEmbedPlayback = true;
        void initializeWatchVideo(videoId);
      }
      return;
    }

    if (videoId && videoId !== session.getActiveVideoId()) {
      void initializeWatchVideo(videoId);
    } else if (!session.getActiveVideoId() && isEmbed) {
      void initializeWatchVideo(videoId);
    } else {
      bindYouTubeVideo();
      pill.ensureMounted();
      session.syncUiAndBadge();
    }
  }

  function handleRuntimeMessage(
    message: RuntimeMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean {
    if (session.isOrphaned() || !message || typeof message.type !== 'string') return false;

    const hasLoadedEmbed = Boolean(
      session.getActiveVideoId() && session.getBoundVideo() && (hadEmbedPlayback || embedActivated),
    );

    if (message.type === 'TJ_GET_TELEMETRY') {
      if (!isSubframe || session.hasActivePlayback()) {
        sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        return false;
      }
      if (!hasLoadedEmbed) {
        return false;
      }
      window.setTimeout(() => {
        if (!session.isOrphaned()) {
          sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        }
      }, 20);
      return true;
    }

    if (isSubframe && !hasLoadedEmbed) {
      return false;
    }

    if (message.type === 'TJ_CLEAR_MANUAL_OVERRIDE') {
      sendResponse({ telemetry: session.clearManualOverride() });
      return false;
    }

    if (message.type === 'TJ_COMMAND') {
      session.handleCommand(message.command);
      sendResponse({ ok: true });
      return false;
    }

    if (handleSessionActionMessage(session, message, sendResponse)) {
      return false;
    }

    return false;
  }

  function registerNavigationListeners(): void {
    const signal = session.getSignal();
    getExt().runtime.onMessage.addListener(handleRuntimeMessage);

    window.addEventListener(
      'message',
      (event: MessageEvent) => {
        if (
          session.isOrphaned() ||
          event.source !== window ||
          event.origin !== window.location.origin
        ) {
          return;
        }
        const data = event.data as
          { source?: string; type?: string; videoId?: string; payload?: unknown } | undefined;
        if (!data || data.source !== MAIN_SOURCE || data.type !== 'TIMEDTEXT_CAPTURED') return;

        const activeId = session.getActiveVideoId();
        if (!activeId || data.videoId !== activeId || !data.payload) return;
        if (session.hasTimeline()) return;

        const parsed = parseJson3Transcript(data.payload, {
          videoId: activeId,
          languageCode: videoMeta?.activeCaptionLang ?? 'en',
        });
        if (parsed.words.length > 0) {
          session.setTimeline(parsed, true);
        }
      },
      { signal },
    );

    if (isEmbed && isSubframe) {
      const onEmbedMediaEvent = (event: Event) => {
        if (session.isOrphaned() || !(event.target instanceof HTMLVideoElement)) return;
        if (event.type === 'play' || event.type === 'playing') {
          hadEmbedPlayback = true;
        }
        if (!embedActivated && (event.type !== 'loadedmetadata' || event.target.readyState >= 1)) {
          embedActivated = true;
          void initializeWatchVideo(getWatchVideoId());
        }
      };
      document.addEventListener('play', onEmbedMediaEvent, { capture: true, signal });
      document.addEventListener('playing', onEmbedMediaEvent, { capture: true, signal });
      document.addEventListener('loadedmetadata', onEmbedMediaEvent, { capture: true, signal });
    }

    document.addEventListener(
      'yt-navigate-start',
      () => {
        if (session.isOrphaned()) return;
        loadGeneration += 1;
        session.resetVideoState();
        videoMeta = null;
      },
      { signal },
    );

    for (const evtName of ['yt-navigate-finish', 'yt-page-data-updated'] as const) {
      document.addEventListener(evtName, handleNavigation, { signal });
    }
  }

  async function bootstrap(): Promise<void> {
    const ready = await session.init();
    if (!ready) return;
    registerNavigationListeners();
    handleNavigation();
  }

  void bootstrap();
}

if (!window.__todayJrIsolatedInstalled) {
  window.__todayJrIsolatedInstalled = true;
  startYouTubeIsolatedWorld();
}
