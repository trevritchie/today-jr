import { RuntimeMessage, TranscriptTimeline } from '../core/types';
import { getExt, isYouTubeOrigin } from '../shared/browser-api';
import {
  extractTrackTimeline,
  fetchSubtitleText,
  findTrackElementSrc,
  GENERIC_ISOLATED_SOURCE,
  GENERIC_MAIN_SOURCE,
  mergeSubtitleTimelines,
  parseSubtitleResource,
} from './generic-captions';
import { buildGenericVideoKey, getGenericVideoTitle, selectPrimaryVideo } from './generic-video';
import { PlaybackSession } from './playback-session';
import { PlayerPill } from './player-pill';
import { handleSessionActionMessage } from './session-actions';
import { postCrossWorldRequest } from './youtube-captions';

declare global {
  interface Window {
    __todayJrGenericIsolatedInstalled?: boolean;
  }
}

function startGenericIsolatedWorld(): void {
  const siteHostname = window.location.hostname;
  const siteId = `site:${siteHostname.toLowerCase()}`;
  const siteOrigin = window.location.origin;

  let trackAbort = new AbortController();
  const capturedChunksByUrl = new Map<string, TranscriptTimeline>();
  let scanTimerId: number | null = null;
  let loadGeneration = 0;

  const session: PlaybackSession = new PlaybackSession({
    getScopeId: () => siteId,
    getTelemetryMeta: () => ({
      title: getGenericVideoTitle(session.getBoundVideo()),
      channelId: siteId,
      channelName: siteHostname,
      sourceKind: 'generic',
      siteOrigin,
    }),
    shouldShowToast: () => session.getSettings().showGenericFloatingBadge,
    canUpdateBadge: () => window === window.top || Boolean(session.getActiveVideoId()),
    onSyncUi: (pillState, video, activeVideoId) => {
      if (session.getSettings().showGenericFloatingBadge && activeVideoId && video) {
        pill.ensureMountedFloating(video);
        pill.update(pillState);
        pill.updateFloatingPosition(video);
      } else {
        pill.unmount();
      }
    },
    onShowToast: (text, options) => {
      pill.showToast(text, options);
    },
    onVideoPlay: (video) => {
      const videoId = session.getActiveVideoId();
      if (!session.hasTimeline() && videoId) {
        ingestTrackTimeline(video, videoId);
      }
    },
    onLoadedMetadata: (video) => {
      const nextKey = buildGenericVideoKey(video);
      if (nextKey !== session.getActiveVideoId()) {
        bindToVideo(video);
        return;
      }
      ingestTrackTimeline(video, nextKey);
      session.syncUiAndBadge();
    },
    onTeardown: () => {
      delete window.__todayJrGenericIsolatedInstalled;
      if (scanTimerId !== null) {
        window.clearTimeout(scanTimerId);
        scanTimerId = null;
      }
      trackAbort.abort();
      try {
        getExt().runtime.onMessage.removeListener(handleRuntimeMessage);
      } catch {
        // Context already invalidated
      }
      pill.destroy();
    },
  });

  const pill = new PlayerPill(session.createPillCallbacks());

  function applyTimeline(nextTimeline: TranscriptTimeline | null): void {
    if (!nextTimeline || nextTimeline.words.length === 0) return;
    const prev = session.getTimeline();
    if (
      prev &&
      prev.words.length === nextTimeline.words.length &&
      prev.averageWpm === nextTimeline.averageWpm
    ) {
      return;
    }
    session.setTimeline(nextTimeline, true);
  }

  function ingestTrackTimeline(video: HTMLVideoElement, videoKey: string): boolean {
    const { timeline: trackTimeline, track } = extractTrackTimeline(video, videoKey);
    if (track) {
      track.addEventListener(
        'cuechange',
        () => {
          if (
            session.isOrphaned() ||
            session.getBoundVideo() !== video ||
            session.getActiveVideoId() !== videoKey
          ) {
            return;
          }
          const updated = extractTrackTimeline(video, videoKey);
          if (updated.timeline) {
            applyTimeline(updated.timeline);
          }
        },
        { signal: trackAbort.signal },
      );
    }
    if (trackTimeline) {
      applyTimeline(trackTimeline);
      return true;
    }
    return false;
  }

  function recordChunkAndMerge(
    url: string,
    text: string,
    contentTypeHint: string,
    videoKey: string,
  ): boolean {
    const parsed = parseSubtitleResource(text, contentTypeHint || url, videoKey);
    if (!parsed) return false;

    if (capturedChunksByUrl.size >= 24 && !capturedChunksByUrl.has(url)) {
      const oldest = capturedChunksByUrl.keys().next().value;
      if (oldest !== undefined) capturedChunksByUrl.delete(oldest);
    }
    capturedChunksByUrl.set(url, parsed);

    const merged = mergeSubtitleTimelines(Array.from(capturedChunksByUrl.values()), videoKey);
    if (merged) {
      applyTimeline(merged);
      return true;
    }
    return false;
  }

  async function loadCaptionsForVideo(
    video: HTMLVideoElement,
    videoKey: string,
    gen: number,
  ): Promise<void> {
    if (session.isOrphaned() || gen !== loadGeneration) return;

    const refreshIfActive = () => {
      if (
        session.isOrphaned() ||
        session.getBoundVideo() !== video ||
        session.getActiveVideoId() !== videoKey
      ) {
        return;
      }
      ingestTrackTimeline(video, videoKey);
    };

    video.textTracks?.addEventListener('addtrack', refreshIfActive, { signal: trackAbort.signal });
    for (const trackEl of Array.from(video.querySelectorAll('track'))) {
      trackEl.addEventListener('load', refreshIfActive, { signal: trackAbort.signal });
    }

    if (ingestTrackTimeline(video, videoKey)) {
      return;
    }

    const mainResult = await postCrossWorldRequest<{
      captured?: Array<{ url: string; contentType: string; text: string }>;
      resourceUrls?: string[];
    }>(
      GENERIC_MAIN_SOURCE,
      GENERIC_ISOLATED_SOURCE,
      'QUERY_CAPTURED_SUBTITLES',
      'CAPTURED_SUBTITLES_RESULT',
      {},
      450,
      trackAbort.signal,
    );
    if (session.isOrphaned() || gen !== loadGeneration || session.getActiveVideoId() !== videoKey) {
      return;
    }

    if (mainResult?.captured && mainResult.captured.length > 0) {
      let applied = false;
      for (const item of mainResult.captured) {
        if (recordChunkAndMerge(item.url, item.text, item.contentType || item.url, videoKey)) {
          applied = true;
        }
      }
      if (applied) return;
    }

    const urlsToTry: string[] = [];
    const trackSrc = findTrackElementSrc(video);
    if (trackSrc) urlsToTry.push(trackSrc);
    for (const resUrl of mainResult?.resourceUrls ?? []) {
      if (!urlsToTry.includes(resUrl)) urlsToTry.push(resUrl);
    }

    for (const url of urlsToTry) {
      if (trackAbort.signal.aborted || gen !== loadGeneration) return;
      const fetched = await fetchSubtitleText(url, trackAbort.signal);
      if (!fetched || gen !== loadGeneration || session.getActiveVideoId() !== videoKey) continue;
      if (recordChunkAndMerge(url, fetched.text, fetched.contentType || url, videoKey)) {
        return;
      }
    }
  }

  function resetTrackState(): void {
    trackAbort.abort();
    trackAbort = new AbortController();
    capturedChunksByUrl.clear();
  }

  function bindToVideo(video: HTMLVideoElement): void {
    if (session.isOrphaned()) return;
    const nextKey = buildGenericVideoKey(video);
    if (video === session.getBoundVideo() && nextKey === session.getActiveVideoId()) {
      session.syncUiAndBadge();
      return;
    }

    const gen = ++loadGeneration;
    resetTrackState();
    session.resetVideoState();
    session.bindVideo(video);
    session.setActiveVideoId(nextKey);
    session.refreshSettings();
    session.syncUiAndBadge();

    void loadCaptionsForVideo(video, nextKey, gen);

    if (!video.paused && !video.ended) {
      session.startTickLoop();
    }
    session.runSingleTick(true);
  }

  function refreshActiveVideo(): void {
    if (session.isOrphaned()) return;
    const best = selectPrimaryVideo();
    if (!best) {
      if (session.getActiveVideoId()) {
        resetTrackState();
        session.resetVideoState();
        session.detachVideo();
        session.syncUiAndBadge();
      }
      return;
    }
    bindToVideo(best);
  }

  function scheduleVideoScan(): void {
    if (session.isOrphaned() || scanTimerId !== null) return;
    scanTimerId = window.setTimeout(() => {
      scanTimerId = null;
      refreshActiveVideo();
    }, 200);
  }

  function handleRuntimeMessage(
    message: RuntimeMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean {
    if (session.isOrphaned() || !message || typeof message.type !== 'string') return false;

    if (message.type === 'TJ_TEARDOWN_GENERIC') {
      session.teardown(true);
      sendResponse({ ok: true });
      return false;
    }

    const hasVideo = Boolean(session.getActiveVideoId() && session.getBoundVideo());

    if (message.type === 'TJ_GET_TELEMETRY') {
      if (hasVideo) {
        sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        return false;
      }
      if (window !== window.top) {
        return false;
      }
      if (!document.querySelector('iframe')) {
        sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        return false;
      }
      window.setTimeout(() => {
        if (!session.isOrphaned()) {
          sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        }
      }, 40);
      return true;
    }

    if (message.type === 'TJ_CLEAR_MANUAL_OVERRIDE') {
      if (!hasVideo) return false;
      sendResponse({ telemetry: session.clearManualOverride() });
      return false;
    }

    if (message.type === 'TJ_COMMAND') {
      if (!hasVideo || !session.handleCommand(message.command)) {
        return false;
      }
      sendResponse({ ok: true });
      return false;
    }

    if (hasVideo && handleSessionActionMessage(session, message, sendResponse)) {
      return false;
    }

    return false;
  }

  async function init(): Promise<void> {
    const ready = await session.init();
    if (!ready) return;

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
          | { source?: string; type?: string; url?: string; contentType?: string; text?: string }
          | undefined;
        if (!data || data.source !== GENERIC_MAIN_SOURCE || data.type !== 'SUBTITLE_CAPTURED') {
          return;
        }
        if (!data.url || typeof data.text !== 'string') return;
        const videoKey = session.getActiveVideoId() ?? window.location.pathname;
        recordChunkAndMerge(data.url, data.text, data.contentType || data.url, videoKey);
      },
      { signal },
    );

    const onMediaActivity = (event: Event) => {
      if (!session.isOrphaned() && event.target instanceof HTMLVideoElement) {
        scheduleVideoScan();
      }
    };
    document.addEventListener('play', onMediaActivity, { capture: true, signal });
    document.addEventListener('loadedmetadata', onMediaActivity, { capture: true, signal });

    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      const mo = new MutationObserver(() => {
        const bound = session.getBoundVideo();
        if (bound && bound.isConnected && !bound.paused) return;
        scheduleVideoScan();
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      signal.addEventListener('abort', () => mo.disconnect(), { once: true });
    }

    const onReposition = () => {
      const bound = session.getBoundVideo();
      if (session.getSettings().showGenericFloatingBadge && bound) {
        pill.updateFloatingPosition(bound);
      }
    };
    window.addEventListener('scroll', onReposition, { passive: true, signal });
    window.addEventListener('resize', onReposition, { passive: true, signal });
    document.addEventListener(
      'fullscreenchange',
      () => {
        if (session.getSettings().showGenericFloatingBadge && session.getBoundVideo()) {
          pill.unmount();
          session.syncUiAndBadge();
        }
      },
      { signal },
    );

    refreshActiveVideo();
  }

  void init();
}

if (!isYouTubeOrigin(window.location.origin) && !window.__todayJrGenericIsolatedInstalled) {
  window.__todayJrGenericIsolatedInstalled = true;
  startGenericIsolatedWorld();
}

export {};
