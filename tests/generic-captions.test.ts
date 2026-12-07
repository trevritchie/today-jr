import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchSubtitleText,
  isAllowedSubtitleUrl,
  mergeSubtitleTimelines,
  pickBestTextTrack,
} from '../src/content/generic-captions';
import { parseWebVtt } from '../src/core/subtitle-parser';

describe('generic-captions URL safety, credential selection, and timeline merging', () => {
  const scope = globalThis as unknown as {
    fetch?: typeof fetch;
    window?: unknown;
  };
  const origFetch = scope.fetch;
  const origWindow = scope.window;

  afterEach(() => {
    scope.fetch = origFetch;
    if (origWindow === undefined) delete scope.window;
    else scope.window = origWindow;
  });

  it('allows http, https, and blob URLs while blocking non-web schemes', () => {
    scope.window = {
      location: { href: 'https://course.example.com/watch', origin: 'https://course.example.com' },
    };
    expect(isAllowedSubtitleUrl('https://cdn.example.com/subs.vtt')).toBe(true);
    expect(isAllowedSubtitleUrl('/subs/lesson1.vtt')).toBe(true);
    expect(isAllowedSubtitleUrl('blob:https://course.example.com/1234')).toBe(true);
    expect(isAllowedSubtitleUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedSubtitleUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedSubtitleUrl('data:text/vtt,WEBVTT')).toBe(false);
  });

  it('uses include on same-origin and same-origin->omit on cross-origin subtitle fetches', async () => {
    scope.window = {
      location: { href: 'https://course.example.com/lesson', origin: 'https://course.example.com' },
    };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.credentials === 'same-origin') {
        throw new Error('CORS credentials blocked');
      }
      return new Response('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n', {
        status: 200,
        headers: { 'content-type': 'text/vtt' },
      });
    });
    scope.fetch = fetchMock as unknown as typeof fetch;

    expect(await fetchSubtitleText('file:///secret.vtt')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const sameOriginRes = await fetchSubtitleText('https://course.example.com/captions.vtt');
    expect(sameOriginRes?.text).toContain('Hello world');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');

    fetchMock.mockClear();
    const crossOriginRes = await fetchSubtitleText('https://cdn.other.example/captions.vtt');
    expect(crossOriginRes?.text).toContain('Hello world');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('same-origin');
    expect(fetchMock.mock.calls[1][1]?.credentials).toBe('omit');
  });

  it('merges HLS chunks with overlap deduplication and picks showing TextTrack first', () => {
    const chunk1 = parseWebVtt('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFirst chunk\n');
    const chunk2 = parseWebVtt(
      'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFirst chunk\n\n00:00:04.000 --> 00:00:06.000\nSecond chunk\n',
    );
    const merged = mergeSubtitleTimelines([chunk1, chunk2], 'hls-vid');
    expect(merged?.words.map((w) => w.text)).toEqual(['First', 'chunk', 'Second', 'chunk']);

    const mockTracks = [
      { kind: 'descriptions', language: 'en', mode: 'showing' },
      { kind: 'subtitles', language: 'fr', mode: 'disabled' },
      { kind: 'captions', language: 'es', mode: 'showing' },
    ] as unknown as TextTrackList;
    expect(pickBestTextTrack(mockTracks)?.language).toBe('es');
  });
});
