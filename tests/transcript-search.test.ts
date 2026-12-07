import { describe, expect, it } from 'vitest';
import { parseJson3Transcript } from '../src/core/transcript-parser';
import { extractRecapSnippet, searchTranscript } from '../src/core/transcript-search';
import { TranscriptTimeline } from '../src/core/types';

function makeSearchTimeline(): TranscriptTimeline {
  return parseJson3Transcript({
    events: [
      {
        tStartMs: 2000,
        dDurationMs: 5000,
        segs: [
          { utf8: 'Welcome', tOffsetMs: 0 },
          { utf8: 'to', tOffsetMs: 600 },
          { utf8: 'composite', tOffsetMs: 1200 },
          { utf8: 'indexes,', tOffsetMs: 2000 },
          { utf8: 'everyone.', tOffsetMs: 3000 },
        ],
      },
      {
        tStartMs: 18000,
        dDurationMs: 5000,
        segs: [
          { utf8: 'Notice', tOffsetMs: 0 },
          { utf8: "it's", tOffsetMs: 700 },
          { utf8: 'not', tOffsetMs: 1400 },
          { utf8: 'a', tOffsetMs: 2000 },
          { utf8: 'b-tree', tOffsetMs: 2600 },
          { utf8: 'index', tOffsetMs: 3400 },
          { utf8: 'here.', tOffsetMs: 4100 },
        ],
      },
      {
        tStartMs: 30000,
        dDurationMs: 3000,
        segs: [
          { utf8: 'Hello', tOffsetMs: 0 },
          { utf8: 'world', tOffsetMs: 1000 },
        ],
      },
    ],
  });
}

describe('extractRecapSnippet', () => {
  it('returns the spoken words inside the rewound window and right-trims cleanly', () => {
    const timeline = makeSearchTimeline();
    expect(extractRecapSnippet(timeline, 2.0, 7.0)).toBe('Welcome to composite indexes, everyone.');
    expect(extractRecapSnippet(timeline, 8.5, 13.0)).toBeNull();

    const longClip = extractRecapSnippet(timeline, 2.0, 23.0, 22);
    expect(longClip).not.toBeNull();
    expect(longClip!.endsWith('…')).toBe(true);
    expect(longClip!.startsWith('Welcome')).toBe(true);
  });
});

describe('searchTranscript', () => {
  it('supports punctuation tolerance, multi-word prefix phrases, and context slices', () => {
    const timeline = makeSearchTimeline();

    const phrase = searchTranscript(timeline, 'composite ind');
    expect(phrase.totalMatches).toBe(1);
    expect(phrase.hits[0]).toMatchObject({
      startSec: 3.2,
      timestampLabel: '0:03',
      match: 'composite indexes,',
    });
    expect(phrase.hits[0].before).toContain('Welcome to');
    expect(phrase.hits[0].after).toContain('everyone.');

    // Contraction without apostrophe and hyphenated compound without hyphen
    expect(searchTranscript(timeline, 'its').totalMatches).toBe(1);
    expect(searchTranscript(timeline, 'btree').totalMatches).toBe(1);

    // Silence gap > 3.0s between t=22.6s ("here.") and t=30.0s ("Hello") must block phrase span
    expect(searchTranscript(timeline, 'here hello').totalMatches).toBe(0);

    // Short 1-2 char queries require prefix match so "in" does not match inside "everyone"
    const shortRes = searchTranscript(timeline, 'in');
    expect(shortRes.totalMatches).toBe(2); // "indexes," and "index"

    expect(searchTranscript(timeline, '   ')).toEqual({ totalMatches: 0, hits: [] });
  });

  it('matches accented Latin and non-Latin Unicode tokens accurately', () => {
    const unicodeTimeline = parseJson3Transcript({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 4000,
          segs: [
            { utf8: 'Café', tOffsetMs: 0 },
            { utf8: 'über', tOffsetMs: 600 },
            { utf8: 'привет,', tOffsetMs: 1200 },
            { utf8: '東京!', tOffsetMs: 1800 },
          ],
        },
      ],
    });

    expect(searchTranscript(unicodeTimeline, 'café').totalMatches).toBe(1);
    expect(searchTranscript(unicodeTimeline, 'über').totalMatches).toBe(1);
    expect(searchTranscript(unicodeTimeline, 'привет').totalMatches).toBe(1);
    expect(searchTranscript(unicodeTimeline, '東京').totalMatches).toBe(1);
  });
});
