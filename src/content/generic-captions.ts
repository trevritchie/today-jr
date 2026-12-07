import {
  CueLike,
  parseSubtitlePayload,
  parseTextTrackCues,
  stripSubtitleMarkup,
} from '../core/subtitle-parser';
import { buildTimelineFromRawWords, RawWordInput } from '../core/transcript-parser';
import { NonSpeechSpan, TranscriptTimeline } from '../core/types';

import {
  GENERIC_ISOLATED_SOURCE,
  GENERIC_MAIN_SOURCE,
  readBoundedResponseText,
} from '../shared/cross-world-bridge';

export { GENERIC_ISOLATED_SOURCE, GENERIC_MAIN_SOURCE };
const MAX_SUBTITLE_TEXT_BYTES = 2_000_000;

function isCaptionOrSubtitleKind(kind: string | undefined): boolean {
  return kind === 'captions' || kind === 'subtitles';
}

function getPreferredLangs(): string[] {
  const browserLang = (navigator.language || 'en').split('-')[0].toLowerCase();
  return Array.from(new Set([browserLang, 'en'].filter(Boolean)));
}

/**
 * Picks the best caption or subtitle `TextTrack`, preferring any actively showing track first.
 */
export function pickBestTextTrack(tracks: TextTrackList | undefined): TextTrack | null {
  if (!tracks || tracks.length === 0) return null;

  const list = Array.from(tracks).filter((t) => isCaptionOrSubtitleKind(t.kind));
  if (list.length === 0) return null;

  const showing = list.find((t) => t.mode === 'showing');
  if (showing) return showing;

  for (const lang of getPreferredLangs()) {
    const matched = list.find((t) => (t.language || '').toLowerCase().startsWith(lang));
    if (matched) return matched;
  }

  return list[0];
}

/**
 * Ensures a disabled caption track loads its cues invisibly (`hidden`) and reads them cleanly.
 */
export function readTextTrackCues(track: TextTrack): CueLike[] {
  if (track.mode === 'disabled') {
    track.mode = 'hidden';
  }
  const cueList = track.cues;
  if (!cueList || cueList.length === 0) return [];

  const result: CueLike[] = [];
  for (let i = 0; i < cueList.length; i += 1) {
    const cue = cueList[i] as TextTrackCue & { text?: string };
    if (
      typeof cue.startTime === 'number' &&
      Number.isFinite(cue.startTime) &&
      typeof cue.endTime === 'number' &&
      Number.isFinite(cue.endTime) &&
      typeof cue.text === 'string' &&
      cue.text.trim()
    ) {
      result.push({
        startTime: cue.startTime,
        endTime: cue.endTime,
        text: cue.text,
      });
    }
  }
  return result;
}

/**
 * Extracts a `TranscriptTimeline` directly from the video's native `textTracks` API.
 */
export function extractTrackTimeline(
  video: HTMLVideoElement,
  videoKey: string,
): {
  timeline: TranscriptTimeline | null;
  track: TextTrack | null;
} {
  const track = pickBestTextTrack(video.textTracks);
  if (!track) {
    return { timeline: null, track: null };
  }
  const cues = readTextTrackCues(track);
  if (cues.length === 0) {
    return { timeline: null, track };
  }
  const parsed = parseTextTrackCues(cues, {
    videoId: videoKey,
    languageCode: track.language || 'en',
  });
  return {
    timeline: parsed.words.length > 0 ? parsed : null,
    track,
  };
}

/**
 * Locates the best `<track src="...">` URL declared on the `<video>` element, if any.
 */
export function findTrackElementSrc(video: HTMLVideoElement): string | null {
  const trackEls = Array.from(video.querySelectorAll('track')).filter(
    (el) => Boolean(el.src) && isCaptionOrSubtitleKind(el.kind || 'subtitles'),
  );
  if (trackEls.length === 0) return null;

  const defaultEl = trackEls.find((el) => el.default);
  if (defaultEl?.src) return defaultEl.src;

  for (const lang of getPreferredLangs()) {
    const matched = trackEls.find((el) => (el.srclang || '').toLowerCase().startsWith(lang));
    if (matched?.src) return matched.src;
  }

  return trackEls[0]?.src ?? null;
}

/**
 * Validates that a subtitle resource URL uses a safe web or blob scheme before fetching.
 */
export function isAllowedSubtitleUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const baseHref =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'https://localhost/';
    const parsed = new URL(rawUrl, baseHref);
    return (
      parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:'
    );
  } catch {
    return false;
  }
}

function isSameOriginUrl(rawUrl: string): boolean {
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    const parsed = new URL(rawUrl, window.location.href);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Fetches a subtitle file safely, restricting schemes and preferring same-origin/anonymous
 * credentials for cross-origin CDNs.
 */
export async function fetchSubtitleText(
  url: string,
  signal?: AbortSignal,
): Promise<{ text: string; contentType: string } | null> {
  if (!isAllowedSubtitleUrl(url)) return null;

  const modes: RequestCredentials[] = isSameOriginUrl(url)
    ? ['include', 'omit']
    : ['same-origin', 'omit'];
  for (const credentials of modes) {
    if (signal?.aborted) return null;
    try {
      const res = await fetch(url, { credentials, signal });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') ?? '';
      const text = await readBoundedResponseText(res, { maxChars: MAX_SUBTITLE_TEXT_BYTES });
      if (!text) continue;
      return { text, contentType };
    } catch {
      // Retry next credentials mode if CORS rejects credentials on wildcard origin
    }
  }
  return null;
}

/**
 * Merges segmented subtitle timelines (e.g. HLS/DASH chunked VTT files) into a single timeline.
 */
export function mergeSubtitleTimelines(
  timelines: readonly TranscriptTimeline[],
  videoId: string,
): TranscriptTimeline | null {
  if (timelines.length === 0) return null;
  if (timelines.length === 1) return timelines[0];

  const rawWords: RawWordInput[] = [];
  const rawSpans: NonSpeechSpan[] = [];
  const seenKeys = new Set<string>();
  let anyAuto = false;
  let lang = 'en';

  for (const tl of timelines) {
    if (tl.isAutoGenerated) anyAuto = true;
    if (tl.languageCode) lang = tl.languageCode;
    for (const w of tl.words) {
      const dedupeKey = `${Math.round(w.startSec * 100)}:${w.text}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      rawWords.push({
        text: w.text,
        effectiveWords: w.effectiveWords,
        startSec: w.startSec,
        explicitEndSec: w.endSec,
      });
    }
    for (const s of tl.nonSpeechSpans) {
      rawSpans.push(s);
    }
  }

  if (rawWords.length === 0) {
    return null;
  }
  const merged = buildTimelineFromRawWords(rawWords, rawSpans, {
    videoId,
    languageCode: lang,
    isAutoGenerated: anyAuto,
  });
  return merged.words.length > 0 ? merged : null;
}

/**
 * Parses raw subtitle payload text safely and appends cues if non-empty.
 */
export function parseSubtitleResource(
  text: string,
  urlOrMime: string,
  videoId: string,
): TranscriptTimeline | null {
  const trimmed = stripSubtitleMarkup(text);
  if (!trimmed) return null;
  const parsed = parseSubtitlePayload(text, urlOrMime, { videoId });
  return parsed.words.length > 0 ? parsed : null;
}
