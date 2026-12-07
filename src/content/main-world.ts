import type { CaptionTrackInfo, MainWorldVideoMeta } from '../core/types';
import {
  canUseSameOriginPostMessage,
  createMainWorldNetworkInterceptor,
  ISOLATED_SOURCE,
  MAIN_SOURCE,
  readBoundedResponseText,
  safePostSameOriginMessage,
} from '../shared/cross-world-bridge';

interface CapturedTimedText {
  url: string;
  payload: unknown | null;
  capturedAt: number;
}

interface PlayerElement extends HTMLElement {
  getPlayerResponse?: () => YouTubePlayerResponse | null;
  getVideoData?: () => { video_id?: string; title?: string; author?: string };
  getOption?: (module: string, option: string) => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  loadModule?: (module: string) => void;
  unloadModule?: (module: string) => void;
}

interface YouTubePlayerResponse {
  videoDetails?: {
    videoId?: string;
    title?: string;
    channelId?: string;
    author?: string;
    isLive?: boolean;
  };
  playabilityStatus?: {
    liveStreamability?: unknown;
  };
  microformat?: {
    playerMicroformatRenderer?: {
      category?: string;
    };
  };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: Array<{
        baseUrl?: string;
        languageCode?: string;
        kind?: string;
        name?: { simpleText?: string; runs?: Array<{ text?: string }> };
        isTranslatable?: boolean;
      }>;
    };
  };
}

declare global {
  interface Window {
    __todayJrMainInstalled?: boolean;
    ytInitialPlayerResponse?: YouTubePlayerResponse;
  }
}

const TIMEDTEXT_PATH_RE = /\/api\/timedtext\b/;
const MAX_TIMEDTEXT_CHARS = 5_000_000;

const capturedByVideoId = new Map<string, CapturedTimedText>();

function extractVideoIdFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.searchParams.get('v');
  } catch {
    return null;
  }
}

function recordTimedText(url: string, payload: unknown | null): void {
  const videoId = extractVideoIdFromUrl(url);
  if (!videoId) return;

  const existing = capturedByVideoId.get(videoId);
  capturedByVideoId.set(videoId, {
    url,
    payload: payload ?? existing?.payload ?? null,
    capturedAt: Date.now(),
  });

  if (capturedByVideoId.size > 12) {
    const oldestKey = capturedByVideoId.keys().next().value;
    if (oldestKey !== undefined) {
      capturedByVideoId.delete(oldestKey);
    }
  }

  safePostSameOriginMessage({
    source: MAIN_SOURCE,
    type: 'TIMEDTEXT_CAPTURED',
    videoId,
    url,
    payload,
  });
}

function installNetworkHooks(): void {
  createMainWorldNetworkInterceptor({
    shouldInspectFetchUrl: (reqUrl) => TIMEDTEXT_PATH_RE.test(reqUrl),
    onFetchResponse: async (reqUrl, response) => {
      const ct = response.headers.get('content-type') ?? '';
      if (reqUrl.includes('fmt=json3') || ct.includes('application/json')) {
        const cloned = response.clone();
        const text = await readBoundedResponseText(cloned, { maxChars: MAX_TIMEDTEXT_CHARS });
        try {
          const payload = text && text.trim().startsWith('{') ? JSON.parse(text) : null;
          recordTimedText(reqUrl, payload);
        } catch {
          recordTimedText(reqUrl, null);
        }
      } else {
        recordTimedText(reqUrl, null);
      }
    },
    shouldTrackXhrUrl: (urlStr) => TIMEDTEXT_PATH_RE.test(urlStr),
    onXhrLoad: (xhr, timedTextUrl) => {
      let payload: unknown | null = null;
      if (
        typeof xhr.responseText === 'string' &&
        xhr.responseText.length <= MAX_TIMEDTEXT_CHARS &&
        xhr.responseText.trim().startsWith('{')
      ) {
        payload = JSON.parse(xhr.responseText);
      }
      recordTimedText(timedTextUrl, payload);
    },
  });
}

function getMoviePlayer(): PlayerElement | null {
  return document.getElementById('movie_player') as PlayerElement | null;
}

function extractTrackName(nameObj?: {
  simpleText?: string;
  runs?: Array<{ text?: string }>;
}): string | undefined {
  if (!nameObj) return undefined;
  if (typeof nameObj.simpleText === 'string') return nameObj.simpleText;
  if (Array.isArray(nameObj.runs)) {
    return nameObj.runs.map((r) => r.text ?? '').join('');
  }
  return undefined;
}

function readVideoMeta(expectedVideoId?: string | null): {
  meta: MainWorldVideoMeta | null;
  capturedPayload: unknown | null;
} {
  const player = getMoviePlayer();
  let playerResponse = player?.getPlayerResponse?.() ?? null;
  const videoData = player?.getVideoData?.();

  // Only fall back to ytInitialPlayerResponse when its videoId matches the requested video
  if (
    (!playerResponse ||
      (expectedVideoId && playerResponse.videoDetails?.videoId !== expectedVideoId)) &&
    window.ytInitialPlayerResponse &&
    (!expectedVideoId || window.ytInitialPlayerResponse.videoDetails?.videoId === expectedVideoId)
  ) {
    playerResponse = window.ytInitialPlayerResponse;
  }

  const videoId =
    playerResponse?.videoDetails?.videoId ?? videoData?.video_id ?? expectedVideoId ?? '';

  if (expectedVideoId && videoId && videoId !== expectedVideoId) {
    return { meta: null, capturedPayload: null };
  }

  if (!videoId) {
    return { meta: null, capturedPayload: null };
  }

  const rawTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const captionTracks: CaptionTrackInfo[] = rawTracks
    .filter((t) => typeof t.baseUrl === 'string' && typeof t.languageCode === 'string')
    .map((t) => ({
      baseUrl: t.baseUrl as string,
      languageCode: t.languageCode as string,
      kind: t.kind,
      name: extractTrackName(t.name),
      isTranslatable: t.isTranslatable,
    }));

  let activeCaptionLang: string | null = null;
  try {
    const activeTrack = player?.getOption?.('captions', 'track') as
      { languageCode?: string } | undefined;
    if (activeTrack && typeof activeTrack.languageCode === 'string') {
      activeCaptionLang = activeTrack.languageCode;
    }
  } catch {
    activeCaptionLang = null;
  }

  const captured = capturedByVideoId.get(videoId);

  const meta: MainWorldVideoMeta = {
    videoId,
    title: playerResponse?.videoDetails?.title ?? videoData?.title ?? document.title,
    channelId: playerResponse?.videoDetails?.channelId ?? '',
    channelName: playerResponse?.videoDetails?.author ?? videoData?.author ?? '',
    category: playerResponse?.microformat?.playerMicroformatRenderer?.category ?? '',
    isLive: Boolean(
      playerResponse?.videoDetails?.isLive || playerResponse?.playabilityStatus?.liveStreamability,
    ),
    captionTracks,
    signedTimedTextUrl: captured?.url ?? null,
    activeCaptionLang,
  };

  return { meta, capturedPayload: captured?.payload ?? null };
}

async function warmCaptionsForVideo(
  expectedVideoId: string,
  languageCode: string,
): Promise<{ signedTimedTextUrl: string | null; capturedPayload: unknown | null }> {
  const player = getMoviePlayer();
  if (!player) {
    return { signedTimedTextUrl: null, capturedPayload: null };
  }

  const existing = capturedByVideoId.get(expectedVideoId);
  if (existing && (existing.payload || existing.url.includes('pot='))) {
    return { signedTimedTextUrl: existing.url, capturedPayload: existing.payload };
  }

  let prevTrack: unknown;
  let hadCaptionsTrack = false;
  try {
    prevTrack = player.getOption?.('captions', 'track') ?? null;
    hadCaptionsTrack = Boolean(
      prevTrack && typeof (prevTrack as { languageCode?: string }).languageCode === 'string',
    );
  } catch {
    prevTrack = null;
  }

  try {
    player.loadModule?.('captions');
    player.setOption?.('captions', 'track', { languageCode });
  } catch {
    return { signedTimedTextUrl: null, capturedPayload: null };
  }

  const deadline = Date.now() + 2200;
  while (Date.now() < deadline) {
    const captured = capturedByVideoId.get(expectedVideoId);
    if (captured) {
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  // Restore user's prior caption visibility state
  try {
    if (hadCaptionsTrack && prevTrack) {
      player.setOption?.('captions', 'track', prevTrack);
    } else {
      player.setOption?.('captions', 'track', {});
      player.unloadModule?.('captions');
    }
  } catch {
    // Ignore restore errors
  }

  const finalCaptured = capturedByVideoId.get(expectedVideoId);
  return {
    signedTimedTextUrl: finalCaptured?.url ?? null,
    capturedPayload: finalCaptured?.payload ?? null,
  };
}

function initMainWorld(): void {
  if (!canUseSameOriginPostMessage() || window.__todayJrMainInstalled) return;
  window.__todayJrMainInstalled = true;

  installNetworkHooks();

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as
      | {
          source?: string;
          type?: string;
          requestId?: string;
          expectedVideoId?: string;
          languageCode?: string;
        }
      | undefined;
    if (!data || data.source !== ISOLATED_SOURCE) return;

    if (data.type === 'QUERY_VIDEO_META') {
      const result = readVideoMeta(data.expectedVideoId);
      safePostSameOriginMessage({
        source: MAIN_SOURCE,
        type: 'VIDEO_META_RESULT',
        requestId: data.requestId,
        meta: result.meta,
        capturedPayload: result.capturedPayload,
      });
      return;
    }

    if (data.type === 'WARM_CAPTIONS') {
      if (!data.expectedVideoId || !data.languageCode) {
        safePostSameOriginMessage({
          source: MAIN_SOURCE,
          type: 'WARM_CAPTIONS_RESULT',
          requestId: data.requestId,
          signedTimedTextUrl: null,
          capturedPayload: null,
        });
        return;
      }
      void (async () => {
        const result = await warmCaptionsForVideo(
          data.expectedVideoId as string,
          data.languageCode as string,
        );
        safePostSameOriginMessage({
          source: MAIN_SOURCE,
          type: 'WARM_CAPTIONS_RESULT',
          requestId: data.requestId,
          signedTimedTextUrl: result.signedTimedTextUrl,
          capturedPayload: result.capturedPayload,
        });
      })();
    }
  });
}

initMainWorld();
