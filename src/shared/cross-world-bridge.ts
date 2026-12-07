export const MAIN_SOURCE = 'today-jr-main';
export const ISOLATED_SOURCE = 'today-jr-isolated';
export const GENERIC_MAIN_SOURCE = 'today-jr-generic-main';
export const GENERIC_ISOLATED_SOURCE = 'today-jr-generic-isolated';

export interface BoundedReadOptions {
  maxChars: number;
  sniffBytes?: number;
  acceptHead?: (head: string) => boolean;
}

export interface MainWorldNetworkInterceptorOptions {
  shouldInspectFetchUrl?: (url: string) => boolean;
  onFetchResponse: (url: string, response: Response) => Promise<void> | void;
  shouldTrackXhrUrl: (url: string) => boolean;
  onXhrLoad: (xhr: XMLHttpRequest, url: string) => void;
}

/**
 * Returns true only when `window.location.origin` is a concrete HTTP(S) origin safe for
 * same-origin `window.postMessage` (returning false in sandboxed `"null"`-origin iframes).
 */
export function canUseSameOriginPostMessage(): boolean {
  if (typeof window === 'undefined') return false;
  const origin = window.location?.origin;
  return typeof origin === 'string' && origin !== 'null' && /^https?:\/\//i.test(origin);
}

/**
 * Posts a same-origin cross-world message safely, no-oping on opaque/sandboxed origins.
 */
export function safePostSameOriginMessage(payload: unknown): boolean {
  if (!canUseSameOriginPostMessage()) return false;
  try {
    window.postMessage(payload, window.location.origin);
    return true;
  } catch {
    return false;
  }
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
  if (signal?.aborted || !canUseSameOriginPostMessage()) {
    return Promise.resolve(null);
  }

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
    const posted = safePostSameOriginMessage({
      source: isolatedSource,
      type: requestType,
      requestId,
      ...payload,
    });
    if (!posted) {
      finish(null);
    }
  });
}

/**
 * Reads text from a cloned `Response` with a strict character budget and optional early header
 * sniffing so large/streaming `text/plain` responses cancel before exhausting memory.
 */
export async function readBoundedResponseText(
  response: Response,
  options: BoundedReadOptions,
): Promise<string | null> {
  const { maxChars, sniffBytes = 512, acceptHead } = options;

  try {
    const rawLen = response.headers?.get?.('content-length');
    if (rawLen) {
      const contentLen = Number(rawLen);
      if (Number.isFinite(contentLen) && contentLen > maxChars) {
        await response.body?.cancel?.().catch(() => {});
        return null;
      }
    }
  } catch {
    // Ignore header inspection failure
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (!text || text.length > maxChars) return null;
    if (acceptHead && !acceptHead(text.slice(0, sniffBytes))) return null;
    return text;
  }

  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalChars = 0;
  let headChecked = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const textChunk = decoder.decode(value, { stream: true });
      if (!textChunk) continue;
      chunks.push(textChunk);
      totalChars += textChunk.length;

      if (totalChars > maxChars) {
        await reader.cancel().catch(() => {});
        return null;
      }

      if (!headChecked && acceptHead && totalChars >= sniffBytes) {
        headChecked = true;
        const head = chunks.join('').slice(0, sniffBytes);
        if (!acceptHead(head)) {
          await reader.cancel().catch(() => {});
          return null;
        }
      }
    }

    const tail = decoder.decode();
    if (tail) {
      chunks.push(tail);
      totalChars += tail.length;
    }
    if (totalChars === 0 || totalChars > maxChars) {
      return null;
    }

    const fullText = chunks.join('');
    if (!headChecked && acceptHead && !acceptHead(fullText.slice(0, sniffBytes))) {
      return null;
    }
    return fullText;
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
}

function extractRequestUrl(input: RequestInfo | URL): string {
  try {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.toString();
    if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
      return input.url;
    }
  } catch {
    // Ignore exotic input shapes
  }
  return '';
}

/**
 * Installs non-invasive `window.fetch` (preserving `Window` receiver binding) and `XMLHttpRequest`
 * passive subtitle interceptors for page-world caption capture.
 */
export function createMainWorldNetworkInterceptor(
  options: MainWorldNetworkInterceptorOptions,
): void {
  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = async function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const reqUrl = extractRequestUrl(input);
      const response = await (init === undefined
        ? nativeFetch.call(window, input)
        : nativeFetch.call(window, input, init));

      try {
        if (reqUrl && (!options.shouldInspectFetchUrl || options.shouldInspectFetchUrl(reqUrl))) {
          void Promise.resolve(options.onFetchResponse(reqUrl, response)).catch(() => {});
        }
      } catch {
        // Never disrupt page network responses
      }
      return response;
    };
  }

  if (typeof XMLHttpRequest === 'undefined') return;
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
    try {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : '';
      if (urlStr && options.shouldTrackXhrUrl(urlStr)) {
        xhrUrls.set(this, urlStr);
      } else {
        xhrUrls.delete(this);
      }
    } catch {
      xhrUrls.delete(this);
    }
    return origOpen.call(this, method, url, asyncFlag ?? true, username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const trackedUrl = xhrUrls.get(this);
    if (trackedUrl) {
      this.addEventListener(
        'load',
        () => {
          try {
            options.onXhrLoad(this, trackedUrl);
          } catch {
            // Never disrupt page XHR consumers
          }
        },
        { once: true },
      );
    }
    return origSend.call(this, body);
  };
}
