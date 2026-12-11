import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionRuntimeMessageHandler } from '../src/content/session-runtime-router';
import { DEFAULT_SETTINGS } from '../src/core/types';
import {
  canUseSameOriginPostMessage,
  createMainWorldNetworkInterceptor,
  readBoundedResponseText,
  safePostSameOriginMessage,
} from '../src/shared/cross-world-bridge';

describe('cross-world-bridge and session-runtime-router', () => {
  const scope = globalThis as unknown as {
    window?: unknown;
    document?: unknown;
    XMLHttpRequest?: unknown;
  };
  const origWindow = scope.window;
  const origDocument = scope.document;
  const origXhr = scope.XMLHttpRequest;

  afterEach(() => {
    if (origWindow === undefined) delete scope.window;
    else scope.window = origWindow;
    if (origDocument === undefined) delete scope.document;
    else scope.document = origDocument;
    if (origXhr === undefined) delete scope.XMLHttpRequest;
    else scope.XMLHttpRequest = origXhr;
  });

  it('rejects opaque "null" origins in sandboxed iframes cleanly', () => {
    const postMessageSpy = vi.fn();
    scope.window = {
      location: { origin: 'null' },
      postMessage: postMessageSpy,
    };

    expect(canUseSameOriginPostMessage()).toBe(false);
    expect(safePostSameOriginMessage({ hello: 'world' })).toBe(false);
    expect(postMessageSpy).not.toHaveBeenCalled();

    scope.window = {
      location: { origin: 'https://course.example.com' },
      postMessage: postMessageSpy,
    };
    expect(canUseSameOriginPostMessage()).toBe(true);
    expect(safePostSameOriginMessage({ hello: 'world' })).toBe(true);
    expect(postMessageSpy).toHaveBeenCalledWith({ hello: 'world' }, 'https://course.example.com');
  });

  it('aborts non-subtitle text/plain streams after sniffBytes and rejects oversized bodies', async () => {
    const enc = new TextEncoder();
    const cancelSpy = vi.fn(async () => {});
    let reads = 0;

    const nonSubtitleStream = {
      headers: { get: () => null },
      body: {
        getReader: () => ({
          read: async () => {
            reads += 1;
            if (reads === 1) {
              return { done: false, value: enc.encode('A'.repeat(600)) };
            }
            return { done: false, value: enc.encode('B'.repeat(600)) };
          },
          cancel: cancelSpy,
        }),
      },
    } as unknown as Response;

    const rejected = await readBoundedResponseText(nonSubtitleStream, {
      maxChars: 10000,
      sniffBytes: 512,
      acceptHead: (head) => head.startsWith('WEBVTT'),
    });
    expect(rejected).toBeNull();
    expect(reads).toBe(1);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    const vttRes = new Response('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nValid cue\n');
    const accepted = await readBoundedResponseText(vttRes, {
      maxChars: 10000,
      sniffBytes: 512,
      acceptHead: (head) => head.startsWith('WEBVTT'),
    });
    expect(accepted).toContain('Valid cue');
  });

  it('calls native fetch with Window receiver binding even when wrapped on a helper object', async () => {
    const mockWin: Record<string, unknown> = {
      location: { origin: 'https://example.com' },
    };
    const nativeFetch = vi.fn(async function (this: unknown, input: RequestInfo | URL) {
      if (this !== mockWin) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return new Response(`ok:${String(input)}`, { status: 200 });
    });
    mockWin.fetch = nativeFetch;
    scope.window = mockWin;
    delete scope.XMLHttpRequest;

    createMainWorldNetworkInterceptor({
      onFetchResponse: () => {},
      shouldTrackXhrUrl: () => false,
      onXhrLoad: () => {},
    });

    const apiWrapper = { wrappedFetch: mockWin.fetch as typeof fetch };
    const res = await apiWrapper.wrappedFetch('https://example.com/captions.vtt');
    expect(await res.text()).toBe('ok:https://example.com/captions.vtt');
  });

  it('blocks subframe TJ_COMMAND broadcasts when subframe is neither actively playing nor focused', () => {
    let focused = false;
    let playing = false;
    const handleCommand = vi.fn(() => true);

    scope.document = {
      hasFocus: () => focused,
      querySelector: () => null,
    };

    const handler = createSessionRuntimeMessageHandler({
      session: {
        isOrphaned: () => false,
        hasActivePlayback: () => playing,
        clearManualOverride: () => ({}) as never,
        handleCommand,
        getSettings: () => DEFAULT_SETTINGS,
        teardown: () => {},
        applyFitToTime: () => null,
        clearFitToTime: () => {},
        searchActiveTranscript: () => ({ totalMatches: 0, hits: [] }),
        seekToTranscriptTime: () => false,
        buildTelemetry: () => ({}) as never,
        toggleEnabledOrResume: async () => {},
        adjustTargetWpm: async () => {},
        setTargetWpmDirect: async () => {},
        setSilenceMode: async () => {},
        setSpeedBounds: async () => {},
        triggerSlowRecap: () => false,
      },
      isSubframe: true,
      canHandleTelemetry: () => true,
      canReplyImmediateTelemetry: () => true,
      telemetryDelayMs: 20,
      canHandleActions: () => true,
    });

    const sendResponse = vi.fn();
    expect(handler({ type: 'TJ_COMMAND', command: 'increase-wpm' }, {}, sendResponse)).toBe(false);
    expect(handleCommand).not.toHaveBeenCalled();

    playing = true;
    expect(handler({ type: 'TJ_COMMAND', command: 'increase-wpm' }, {}, sendResponse)).toBe(false);
    expect(handleCommand).toHaveBeenCalledWith('increase-wpm');
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });

    playing = false;
    focused = true;
    handler({ type: 'TJ_COMMAND', command: 'decrease-wpm' }, {}, sendResponse);
    expect(handleCommand).toHaveBeenCalledWith('decrease-wpm');
  });
});
