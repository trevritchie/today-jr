import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchJson3Payload,
  isAllowedYouTubeTimedTextUrl,
  pickBestCaptionTrack,
  toJson3Url,
} from '../src/content/youtube-captions';

describe('youtube-captions origin validation, track selection, and URL handling', () => {
  const scope = globalThis as unknown as {
    fetch?: typeof fetch;
    window?: unknown;
    navigator?: unknown;
  };
  const origFetch = scope.fetch;
  const origWindow = scope.window;

  afterEach(() => {
    scope.fetch = origFetch;
    if (origWindow === undefined) delete scope.window;
    else scope.window = origWindow;
  });

  it('allows only HTTPS YouTube and youtube-nocookie timedtext URLs and rejects third-party/unsafe URLs', () => {
    expect(
      isAllowedYouTubeTimedTextUrl('https://www.youtube.com/api/timedtext?v=abc123&lang=en'),
    ).toBe(true);
    expect(
      isAllowedYouTubeTimedTextUrl(
        'https://www.youtube-nocookie.com/api/timedtext?v=abc123&lang=en',
      ),
    ).toBe(true);
    expect(isAllowedYouTubeTimedTextUrl('/api/timedtext?v=abc123')).toBe(true);

    expect(isAllowedYouTubeTimedTextUrl('https://evil.example.com/api/timedtext?v=abc')).toBe(
      false,
    );
    expect(isAllowedYouTubeTimedTextUrl('http://www.youtube.com/api/timedtext?v=abc')).toBe(false);
    expect(isAllowedYouTubeTimedTextUrl('file:///etc/passwd')).toBe(false);
  });

  it('rejects disallowed origins before calling credentialed fetch and supports nocookie retry fallback', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith('https://www.youtube.com/')) {
        throw new Error('Cross-origin blocked');
      }
      return new Response(JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'Hi' }] }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    scope.fetch = fetchMock as unknown as typeof fetch;

    expect(await fetchJson3Payload('https://evil.example.com/api/timedtext')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    scope.window = { location: { origin: 'https://www.youtube-nocookie.com' } };
    const payload = await fetchJson3Payload('https://www.youtube.com/api/timedtext?v=123&lang=en');
    expect(payload).toEqual({ events: [{ tStartMs: 0, segs: [{ utf8: 'Hi' }] }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('https://www.youtube-nocookie.com/api/timedtext');
  });

  it('prefers ASR tracks in active/preferred language and normalizes fmt=json3 query params', () => {
    expect(toJson3Url('https://www.youtube.com/api/timedtext?v=xyz&lang=en')).toBe(
      'https://www.youtube.com/api/timedtext?v=xyz&lang=en&fmt=json3',
    );

    const best = pickBestCaptionTrack(
      [
        { baseUrl: 'u-en-man', languageCode: 'en' },
        { baseUrl: 'u-en-asr', languageCode: 'en', kind: 'asr' },
        { baseUrl: 'u-es-asr', languageCode: 'es', kind: 'asr' },
      ],
      'en',
    );
    expect(best?.baseUrl).toBe('u-en-asr');
    expect(pickBestCaptionTrack([], null)).toBeNull();
  });
});
