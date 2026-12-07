import { isYouTubeOrigin } from '../core/origin-patterns';
import { TranscriptTimeline } from '../core/types';
import { getExt } from '../shared/browser-api';
import {
  canUseSameOriginPostMessage,
  GENERIC_ISOLATED_SOURCE,
  GENERIC_MAIN_SOURCE,
  postCrossWorldRequest,
  safePostSameOriginMessage,
} from '../shared/cross-world-bridge';
import {
  extractTrackTimeline,
  fetchSubtitleText,
  findTrackElementSrc,
  isAllowedSubtitleUrl,
  mergeSubtitleTimelines,
  parseSubtitleResource,
} from './generic-captions';
import { buildGenericVideoKey, getGenericVideoTitle, selectPrimaryVideo } from './generic-video';
import { PlaybackSession } from './playback-session';
import { PlayerPill } from './player-pill';
import { createSessionRuntimeMessageHandler } from './session-runtime-router';

declare global {
  interface Window {
    __todayJrGenericIsolatedInstalled?: boolean;
  }
}

function startGenericIsolatedWorld(): void {
  const siteHostname = window.location.hostname;
  const siteId = `site:${siteHostname.toLowerCase()}`;
  const siteOrigin = window.location.origin;
  const isSubframe = window !== window.top;

  const MAX_CAPTURED_CHUNKS = 2000;
  const MAX_CAPTURED_TOTAL_WORDS = 80_000;
  const MAX_CAPTURED_TEXT_CHARS = 2_000_000;

  let trackAbort = new AbortController();
  let attachedTracks = new WeakSet<TextTrack>();
  let lastTrackSignature = new WeakMap<TextTrack, string>();
  const capturedChunksByUrl = new Map<string, TranscriptTimeline>();
  let totalCapturedWords = 0;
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
        getExt().runtime.onMessage.removeListener(runtimeMessageHandler);
      } catch {
        // Context already invalidated
      }
      pill.destroy();
    },
  });

  const pill = new PlayerPill(session.createPillCallbacks());

  const hasBoundVideo = () => Boolean(session.getActiveVideoId() && session.getBoundVideo());
  const runtimeMessageHandler = createSessionRuntimeMessageHandler({
    session,
    isSubframe,
    canReplyImmediateTelemetry: () =>
      hasBoundVideo() || (!isSubframe && !document.querySelector('iframe')),
    canHandleTelemetry: () => hasBoundVideo() || !isSubframe,
    telemetryDelayMs: 40,
    canHandleActions: hasBoundVideo,
    supportGenericTeardown: true,
  });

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
    session.setTimeline(nextTimeline, !session.hasTimeline());
  }

  function ingestTrackTimeline(video: HTMLVideoElement, videoKey: string): boolean {
    const { timeline: trackTimeline, track } = extractTrackTimeline(video, videoKey);
    if (track) {
      if (!attachedTracks.has(track)) {
        attachedTracks.add(track);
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
            const cueCount = track.cues?.length ?? 0;
            const lastCue = cueCount > 0 ? track.cues?.[cueCount - 1] : null;
            const sig = `${cueCount}:${lastCue ? lastCue.endTime : 0}`;
            if (lastTrackSignature.get(track) === sig) {
              return;
            }
            lastTrackSignature.set(track, sig);
            const updated = extractTrackTimeline(video, videoKey);
            if (updated.timeline) {
              applyTimeline(updated.timeline);
            }
          },
          { signal: trackAbort.signal },
        );
      }
      if (track.cues) {
        const cueCount = track.cues.length;
        const lastCue = cueCount > 0 ? track.cues[cueCount - 1] : null;
        lastTrackSignature.set(track, `${cueCount}:${lastCue ? lastCue.endTime : 0}`);
      }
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

    const existing = capturedChunksByUrl.get(url);
    if (existing) {
      totalCapturedWords = Math.max(0, totalCapturedWords - existing.words.length);
      capturedChunksByUrl.delete(url);
    }
    capturedChunksByUrl.set(url, parsed);
    totalCapturedWords += parsed.words.length;

    while (
      capturedChunksByUrl.size > MAX_CAPTURED_CHUNKS ||
      (capturedChunksByUrl.size > 1 && totalCapturedWords > MAX_CAPTURED_TOTAL_WORDS)
    ) {
      const oldestKey = capturedChunksByUrl.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestChunk = capturedChunksByUrl.get(oldestKey);
      if (oldestChunk) {
        totalCapturedWords = Math.max(0, totalCapturedWords - oldestChunk.words.length);
      }
      capturedChunksByUrl.delete(oldestKey);
    }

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
    attachedTracks = new WeakSet<TextTrack>();
    lastTrackSignature = new WeakMap<TextTrack, string>();
    capturedChunksByUrl.clear();
    totalCapturedWords = 0;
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
    safePostSameOriginMessage({
      source: GENERIC_ISOLATED_SOURCE,
      type: 'CLEAR_CAPTURED_SUBTITLES',
    });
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

  async function init(): Promise<void> {
    const ready = await session.init();
    if (!ready) return;

    const signal = session.getSignal();
    getExt().runtime.onMessage.addListener(runtimeMessageHandler);

    window.addEventListener(
      'message',
      (event: MessageEvent) => {
        if (
          session.isOrphaned() ||
          !canUseSameOriginPostMessage() ||
          event.source !== window ||
          event.origin !== window.location.origin
        ) {
          return;
        }
        const data = event.data as
          | {
              source?: unknown;
              type?: unknown;
              url?: unknown;
              contentType?: unknown;
              text?: unknown;
            }
          | undefined;
        if (!data || data.source !== GENERIC_MAIN_SOURCE || data.type !== 'SUBTITLE_CAPTURED') {
          return;
        }
        if (
          typeof data.url !== 'string' ||
          typeof data.text !== 'string' ||
          data.text.length === 0 ||
          data.text.length > MAX_CAPTURED_TEXT_CHARS ||
          !isAllowedSubtitleUrl(data.url)
        ) {
          return;
        }
        const contentType = typeof data.contentType === 'string' ? data.contentType : '';
        const videoKey = session.getActiveVideoId() ?? window.location.pathname;
        recordChunkAndMerge(data.url, data.text, contentType || data.url, videoKey);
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

if (
  canUseSameOriginPostMessage() &&
  !isYouTubeOrigin(window.location.origin) &&
  !window.__todayJrGenericIsolatedInstalled
) {
  window.__todayJrGenericIsolatedInstalled = true;
  startGenericIsolatedWorld();
}

export {};
