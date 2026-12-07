import { isYouTubeOrigin } from '../core/origin-patterns';
import {
  canUseSameOriginPostMessage,
  createMainWorldNetworkInterceptor,
  GENERIC_ISOLATED_SOURCE,
  GENERIC_MAIN_SOURCE,
  readBoundedResponseText,
  safePostSameOriginMessage,
} from '../shared/cross-world-bridge';

interface CapturedSubtitle {
  url: string;
  contentType: string;
  text: string;
  capturedAt: number;
}

declare global {
  interface Window {
    __todayJrGenericMainInstalled?: boolean;
  }
}

const MAX_CAPTURED_ENTRIES = 64;
const MAX_PAYLOAD_CHARS = 2_000_000;

const SUBTITLE_EXT_RE = /\.(?:vtt|srt|ttml|dfxp)(?:[?#]|$)/i;
const SUBTITLE_QUERY_RE = /[?&](?:fmt|format|type)=(?:vtt|srt|ttml|dfxp)\b/i;
const SUBTITLE_MIME_RE =
  /\b(?:text\/vtt|application\/x-subrip|application\/ttml\+xml|text\/srt)\b/i;
const NON_SUBTITLE_EXT_RE =
  /\.(?:js|mjs|css|json|html|m3u8|mpd|mp4|m4s|ts|webm|aac|png|jpg|webp)(?:[?#]|$)/i;

const capturedPayloads = new Map<string, CapturedSubtitle>();
let clearedAtPerfMs = 0;

function isSubtitleUrl(url: string): boolean {
  return SUBTITLE_EXT_RE.test(url) || SUBTITLE_QUERY_RE.test(url);
}

function shouldInspectResponse(url: string, contentType: string): boolean {
  if (isSubtitleUrl(url) || SUBTITLE_MIME_RE.test(contentType)) {
    return true;
  }
  const ct = contentType.toLowerCase();
  return ct.includes('text/plain') && !NON_SUBTITLE_EXT_RE.test(url);
}

function looksLikeSubtitleText(text: string): boolean {
  const head = text.trimStart().slice(0, 512);
  if (!head) return false;
  return (
    /^WEBVTT\b/i.test(head) ||
    head.includes('-->') ||
    /<p\b[^>]*begin\s*=/i.test(head) ||
    /^<(?:tt|\?xml)\b/i.test(head)
  );
}

function recordCapturedSubtitle(url: string, contentType: string, text: string): void {
  if (!text || text.length > MAX_PAYLOAD_CHARS) return;
  if (!isSubtitleUrl(url) && !SUBTITLE_MIME_RE.test(contentType) && !looksLikeSubtitleText(text)) {
    return;
  }

  capturedPayloads.set(url, {
    url,
    contentType,
    text,
    capturedAt: Date.now(),
  });

  if (capturedPayloads.size > MAX_CAPTURED_ENTRIES) {
    const oldestKey = capturedPayloads.keys().next().value;
    if (oldestKey !== undefined) {
      capturedPayloads.delete(oldestKey);
    }
  }

  safePostSameOriginMessage({
    source: GENERIC_MAIN_SOURCE,
    type: 'SUBTITLE_CAPTURED',
    url,
    contentType,
    text,
  });
}

function collectResourceSubtitleUrls(): string[] {
  try {
    const entries = performance.getEntriesByType('resource');
    const urls: string[] = [];
    for (let i = entries.length - 1; i >= 0 && urls.length < 10; i -= 1) {
      const entry = entries[i];
      if (!entry || entry.startTime < clearedAtPerfMs) continue;
      const name = entry.name ?? '';
      if (name && isSubtitleUrl(name) && !capturedPayloads.has(name) && !urls.includes(name)) {
        urls.push(name);
      }
    }
    return urls.reverse();
  } catch {
    return [];
  }
}

function installNetworkHooks(): void {
  createMainWorldNetworkInterceptor({
    onFetchResponse: async (reqUrl, response) => {
      const ct = response.headers.get('content-type') ?? '';
      if (!shouldInspectResponse(reqUrl, ct)) return;
      const cloned = response.clone();
      const text = await readBoundedResponseText(cloned, {
        maxChars: MAX_PAYLOAD_CHARS,
        sniffBytes: 512,
        acceptHead: (head) =>
          isSubtitleUrl(reqUrl) || SUBTITLE_MIME_RE.test(ct) || looksLikeSubtitleText(head),
      });
      if (text) {
        recordCapturedSubtitle(reqUrl, ct, text);
      }
    },
    shouldTrackXhrUrl: (urlStr) => !NON_SUBTITLE_EXT_RE.test(urlStr),
    onXhrLoad: (xhr, candidateUrl) => {
      if (xhr.responseType !== '' && xhr.responseType !== 'text') return;
      const ct = xhr.getResponseHeader('content-type') ?? '';
      if (shouldInspectResponse(candidateUrl, ct) && typeof xhr.responseText === 'string') {
        recordCapturedSubtitle(candidateUrl, ct, xhr.responseText);
      }
    },
  });
}

function initGenericMainWorld(): void {
  if (!canUseSameOriginPostMessage() || isYouTubeOrigin(window.location.origin)) {
    return;
  }
  if (window.__todayJrGenericMainInstalled) return;
  window.__todayJrGenericMainInstalled = true;

  installNetworkHooks();

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as { source?: string; type?: string; requestId?: string } | undefined;
    if (!data || data.source !== GENERIC_ISOLATED_SOURCE) return;

    if (data.type === 'CLEAR_CAPTURED_SUBTITLES') {
      capturedPayloads.clear();
      clearedAtPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
      return;
    }

    if (data.type === 'QUERY_CAPTURED_SUBTITLES') {
      safePostSameOriginMessage({
        source: GENERIC_MAIN_SOURCE,
        type: 'CAPTURED_SUBTITLES_RESULT',
        requestId: data.requestId,
        captured: Array.from(capturedPayloads.values()),
        resourceUrls: collectResourceSubtitleUrls(),
      });
    }
  });
}

initGenericMainWorld();

export {};
