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

const GENERIC_MAIN_SOURCE = 'today-jr-generic-main';
const GENERIC_ISOLATED_SOURCE = 'today-jr-generic-isolated';
const MAX_CAPTURED_ENTRIES = 12;
const MAX_PAYLOAD_CHARS = 2_000_000;

const SUBTITLE_EXT_RE = /\.(?:vtt|srt|ttml|dfxp)(?:[?#]|$)/i;
const SUBTITLE_QUERY_RE = /[?&](?:fmt|format|type)=(?:vtt|srt|ttml|dfxp)\b/i;
const SUBTITLE_MIME_RE =
  /\b(?:text\/vtt|application\/x-subrip|application\/ttml\+xml|text\/srt)\b/i;
const NON_SUBTITLE_EXT_RE =
  /\.(?:js|mjs|css|json|html|m3u8|mpd|mp4|m4s|ts|webm|aac|png|jpg|webp)(?:[?#]|$)/i;

const capturedPayloads = new Map<string, CapturedSubtitle>();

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

  window.postMessage(
    {
      source: GENERIC_MAIN_SOURCE,
      type: 'SUBTITLE_CAPTURED',
      url,
      contentType,
      text,
    },
    window.location.origin,
  );
}

function collectResourceSubtitleUrls(): string[] {
  try {
    const entries = performance.getEntriesByType('resource');
    const urls: string[] = [];
    for (let i = entries.length - 1; i >= 0 && urls.length < 10; i -= 1) {
      const name = entries[i]?.name ?? '';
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
  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = async function patchedGenericFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const reqUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      const response = await nativeFetch.apply(this, [input, init] as Parameters<typeof fetch>);

      try {
        const ct = response.headers.get('content-type') ?? '';
        if (reqUrl && shouldInspectResponse(reqUrl, ct)) {
          const cloned = response.clone();
          void (async () => {
            try {
              const text = await cloned.text();
              recordCapturedSubtitle(reqUrl, ct, text);
            } catch {
              // Ignore body read error on aborted or opaque stream
            }
          })();
        }
      } catch {
        // Never disrupt page network responses
      }

      return response;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const xhrUrls = new WeakMap<XMLHttpRequest, string>();

  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    asyncFlag?: boolean,
    username?: string | null,
    password?: string | null,
  ): void {
    const urlStr = typeof url === 'string' ? url : url.toString();
    if (!NON_SUBTITLE_EXT_RE.test(urlStr)) {
      xhrUrls.set(this, urlStr);
    } else {
      xhrUrls.delete(this);
    }
    return origOpen.call(this, method, url, asyncFlag ?? true, username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const candidateUrl = xhrUrls.get(this);
    if (candidateUrl) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.responseType !== '' && this.responseType !== 'text') return;
            const ct = this.getResponseHeader('content-type') ?? '';
            if (shouldInspectResponse(candidateUrl, ct) && typeof this.responseText === 'string') {
              recordCapturedSubtitle(candidateUrl, ct, this.responseText);
            }
          } catch {
            // Ignore non-text XHR responses
          }
        },
        { once: true },
      );
    }
    return origSend.call(this, body);
  };
}

function initGenericMainWorld(): void {
  if (
    window.location.origin === 'https://www.youtube.com' ||
    window.location.origin === 'https://www.youtube-nocookie.com'
  ) {
    return;
  }
  if (window.__todayJrGenericMainInstalled) return;
  window.__todayJrGenericMainInstalled = true;

  installNetworkHooks();

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as { source?: string; type?: string; requestId?: string } | undefined;
    if (!data || data.source !== GENERIC_ISOLATED_SOURCE) return;

    if (data.type === 'QUERY_CAPTURED_SUBTITLES') {
      window.postMessage(
        {
          source: GENERIC_MAIN_SOURCE,
          type: 'CAPTURED_SUBTITLES_RESULT',
          requestId: data.requestId,
          captured: Array.from(capturedPayloads.values()),
          resourceUrls: collectResourceSubtitleUrls(),
        },
        window.location.origin,
      );
    }
  });
}

initGenericMainWorld();

export {};
