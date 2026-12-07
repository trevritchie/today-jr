import { parseJson3Transcript } from '../core/transcript-parser';
import { CaptionTrackInfo, MainWorldVideoMeta, TranscriptTimeline } from '../core/types';

export const MAIN_SOURCE = 'today-jr-main';
export const ISOLATED_SOURCE = 'today-jr-isolated';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Sends a correlated message across isolated/main worlds and awaits the matching reply or timeout/abort.
 */
export function postCrossWorldRequest<T>(
  mainSource: string,
  isolatedSource: string,
  requestType: string,
  responseType: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null);

  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;

    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };

    const onAbort = () => finish(null);
    const timer = window.setTimeout(() => finish(null), timeoutMs);

    function onMsg(event: MessageEvent): void {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; type?: string; requestId?: string } | undefined;
      if (
        !data ||
        data.source !== mainSource ||
        data.type !== responseType ||
        data.requestId !== requestId
      ) {
        return;
      }
      finish(data as T);
    }

    signal?.addEventListener('abort', onAbort, { once: true });
    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        source: isolatedSource,
        type: requestType,
        requestId,
        ...payload,
      },
      window.location.origin,
    );
  });
}

/**
 * Sends a correlated message to `main-world.ts` and awaits the matching reply or timeout/abort.
 */
export function postToMainAndWait<T>(
  requestType: string,
  responseType: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<T | null> {
  return postCrossWorldRequest<T>(
    MAIN_SOURCE,
    ISOLATED_SOURCE,
    requestType,
    responseType,
    payload,
    timeoutMs,
    signal,
  );
}

/**
 * Polls main-world player metadata until the expected watch video ID is ready.
 */
export async function queryMetaWithRetries(
  videoId: string | null,
  signal?: AbortSignal,
): Promise<{
  meta: MainWorldVideoMeta | null;
  capturedPayload: unknown | null;
}> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (signal?.aborted) {
      return { meta: null, capturedPayload: null };
    }
    const res = await postToMainAndWait<{
      meta: MainWorldVideoMeta | null;
      capturedPayload: unknown | null;
    }>('QUERY_VIDEO_META', 'VIDEO_META_RESULT', { expectedVideoId: videoId }, 600, signal);

    if (res?.meta && res.meta.videoId && (!videoId || res.meta.videoId === videoId)) {
      return res;
    }
    await sleep(200, signal);
  }
  return { meta: null, capturedPayload: null };
}

function getDefaultTimedTextOrigin(): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    window.location.origin.startsWith('http')
  ) {
    return window.location.origin;
  }
  return 'https://www.youtube.com';
}

export function toJson3Url(rawUrl: string, baseOrigin = getDefaultTimedTextOrigin()): string {
  const url = new URL(rawUrl, baseOrigin);
  url.searchParams.set('fmt', 'json3');
  return url.toString();
}

export function pickBestCaptionTrack(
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

export async function fetchJson3Payload(
  url: string,
  signal?: AbortSignal,
): Promise<unknown | null> {
  const primaryUrl = toJson3Url(url);
  const candidates = [primaryUrl];

  if (
    typeof window !== 'undefined' &&
    window.location?.origin === 'https://www.youtube-nocookie.com'
  ) {
    try {
      const parsed = new URL(primaryUrl);
      if (parsed.origin === 'https://www.youtube.com') {
        candidates.push(`https://www.youtube-nocookie.com${parsed.pathname}${parsed.search}`);
      }
    } catch {
      // Ignore URL parse error
    }
  }

  for (const candidate of candidates) {
    if (signal?.aborted) return null;
    try {
      const res = await fetch(candidate, { credentials: 'include', signal });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text || !text.trim().startsWith('{')) continue;
      return JSON.parse(text);
    } catch {
      // Retry alternate YouTube origin when nocookie embed hits cross-origin rejection
    }
  }
  return null;
}

/**
 * Loads caption timing via network-captured payload, direct timedtext URL, or caption warming.
 */
export async function loadCaptionsWithFallback(
  meta: MainWorldVideoMeta,
  capturedPayload: unknown | null,
  signal?: AbortSignal,
): Promise<{ timeline: TranscriptTimeline | null }> {
  if (meta.isLive || signal?.aborted) {
    return { timeline: null };
  }

  const chosenTrack = pickBestCaptionTrack(meta.captionTracks, meta.activeCaptionLang);
  if (!chosenTrack && !meta.signedTimedTextUrl && !capturedPayload) {
    return { timeline: null };
  }

  let json3Payload = capturedPayload;

  if (!json3Payload && meta.signedTimedTextUrl) {
    json3Payload = await fetchJson3Payload(meta.signedTimedTextUrl, signal);
  }

  if (!json3Payload && chosenTrack && !signal?.aborted) {
    json3Payload = await fetchJson3Payload(chosenTrack.baseUrl, signal);
  }

  // Fallback: temporarily warm YouTube's caption module while hiding on-screen caption UI
  if (!json3Payload && chosenTrack && !signal?.aborted) {
    const captionContainer = document.querySelector(
      '#movie_player .ytp-caption-window-container',
    ) as HTMLElement | null;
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
        signal,
      );

      if (warmed?.capturedPayload) {
        json3Payload = warmed.capturedPayload;
      } else if (warmed?.signedTimedTextUrl && !signal?.aborted) {
        json3Payload = await fetchJson3Payload(warmed.signedTimedTextUrl, signal);
      }
    } finally {
      if (captionContainer) {
        captionContainer.style.display = prevDisplay;
      }
    }
  }

  if (!json3Payload || signal?.aborted) {
    return { timeline: null };
  }

  const parsed = parseJson3Transcript(json3Payload, {
    videoId: meta.videoId,
    languageCode: chosenTrack?.languageCode ?? 'en',
    isAutoGenerated: chosenTrack?.kind === 'asr',
  });

  return { timeline: parsed.words.length > 0 ? parsed : null };
}
