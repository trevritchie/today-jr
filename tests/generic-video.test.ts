import { describe, expect, it } from 'vitest';
import { scoreVideoCandidate } from '../src/content/generic-video';

describe('generic-video candidate scoring', () => {
  it('disqualifies tiny, invisible, uninitialized, or short looping decorative videos', () => {
    expect(
      scoreVideoCandidate({
        width: 120,
        height: 80,
        paused: false,
        ended: false,
        muted: false,
        volume: 1,
        loop: false,
        duration: 120,
        readyState: 4,
        hasCurrentSrc: true,
        textTrackCount: 1,
      }),
    ).toBe(-1);

    expect(
      scoreVideoCandidate({
        width: 1280,
        height: 720,
        paused: false,
        ended: false,
        muted: true,
        volume: 0,
        loop: true,
        duration: 8,
        readyState: 4,
        hasCurrentSrc: true,
        textTrackCount: 0,
      }),
    ).toBe(-1);

    expect(
      scoreVideoCandidate({
        width: 640,
        height: 360,
        paused: true,
        ended: false,
        muted: true,
        volume: 0,
        loop: false,
        duration: Number.NaN,
        readyState: 0,
        hasCurrentSrc: false,
        textTrackCount: 0,
      }),
    ).toBe(-1);
  });

  it('prefers actively playing audible captioned video over muted preview or paused players', () => {
    const activeCaptioned = scoreVideoCandidate({
      width: 854,
      height: 480,
      paused: false,
      ended: false,
      muted: false,
      volume: 1,
      loop: false,
      duration: 600,
      readyState: 4,
      hasCurrentSrc: true,
      textTrackCount: 1,
    });

    const pausedLarge = scoreVideoCandidate({
      width: 1280,
      height: 720,
      paused: true,
      ended: false,
      muted: false,
      volume: 1,
      loop: false,
      duration: 600,
      readyState: 4,
      hasCurrentSrc: true,
      textTrackCount: 1,
    });

    const mutedPreview = scoreVideoCandidate({
      width: 1280,
      height: 720,
      paused: false,
      ended: false,
      muted: true,
      volume: 1,
      loop: false,
      duration: 600,
      readyState: 4,
      hasCurrentSrc: true,
      textTrackCount: 0,
    });

    expect(activeCaptioned).toBeGreaterThan(pausedLarge);
    expect(activeCaptioned).toBeGreaterThan(mutedPreview);
  });
});
