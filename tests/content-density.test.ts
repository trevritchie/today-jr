import { describe, expect, it } from 'vitest';
import { computeWindowSmartAdjustment, getContentDensityIndex } from '../src/core/content-density';
import { parseJson3Transcript } from '../src/core/transcript-parser';
import { TranscriptTimeline } from '../src/core/types';

function makeTimelineFromWords(wordsText: string[], stepSec = 0.4): TranscriptTimeline {
  const segs = wordsText.map((utf8, i) => ({ utf8: `${utf8} `, tOffsetMs: i * stepSec * 1000 }));
  return parseJson3Transcript({
    events: [
      {
        tStartMs: 0,
        dDurationMs: wordsText.length * stepSec * 1000,
        segs,
      },
    ],
  });
}

describe('content-density classification and window adjustments', () => {
  it('discounts vocal fillers, multi-word discourse hedges, and lexical fluff up to bounded 0.80 cap', () => {
    const timeline = makeTimelineFromWords([
      'So',
      'yeah,',
      'um,',
      'you',
      'know,',
      'I',
      'mean',
      'it',
      'is',
      'basically',
      'good.',
    ]);
    const idx = getContentDensityIndex(timeline);

    // "So yeah," -> 0.50, "um," -> 0.35, "you know," -> 0.50, "I mean" -> 0.50, "basically" -> 0.55
    expect(idx.fillerMultiplier[0]).toBeCloseTo(0.5, 2);
    expect(idx.fillerMultiplier[1]).toBeCloseTo(0.5, 2);
    expect(idx.fillerMultiplier[2]).toBeCloseTo(0.35, 2);
    expect(idx.fillerMultiplier[3]).toBeCloseTo(0.5, 2);
    expect(idx.fillerMultiplier[4]).toBeCloseTo(0.5, 2);
    expect(idx.fillerMultiplier[9]).toBeCloseTo(0.55, 2);
    expect(idx.fillerMultiplier[10]).toBe(1.0);

    let totalEff = 0;
    let totalFillerEff = 0;
    for (let i = 0; i < timeline.words.length; i += 1) {
      const ew = timeline.words[i].effectiveWords;
      totalEff += ew;
      totalFillerEff +=
        idx.fillerMultiplier[i] < 1.0 ? Math.min(ew, 1.0) * idx.fillerMultiplier[i] : ew;
    }

    const res = computeWindowSmartAdjustment({
      weightedEffWords: totalEff,
      weightedFillerEffWords: totalFillerEff,
      weightedRawWords: timeline.words.length,
      weightedDensePoints: 0,
      denseTokenCount: 0,
      options: { discountFillers: true, easeTechnicalDensity: false },
    });

    expect(res.multiplier).toBeGreaterThanOrEqual(0.88);
    expect(res.multiplier).toBeLessThan(0.93);
    expect(res.pacingCue).toBe('filler');
  });

  it('ignores single stray numbers and common everyday long words while easing genuine technical clusters', () => {
    const casual = makeTimelineFromWords([
      'Everyone',
      'was',
      'really',
      'interested',
      'in',
      'everything',
      'happening',
      'back',
      'in',
      '2026',
      'today.',
    ]);
    const casualIdx = getContentDensityIndex(casual);
    let strayDensePoints = 0;
    let strayCount = 0;
    for (let i = 0; i < casual.words.length; i += 1) {
      if (casualIdx.densityScore[i] > 0) {
        strayDensePoints += casualIdx.densityScore[i];
        strayCount += 1;
      }
    }
    expect(strayCount).toBe(1); // Only "2026", not "everything"/"interested"/"happening"
    const casualAdj = computeWindowSmartAdjustment({
      weightedEffWords: casual.words.length,
      weightedFillerEffWords: casual.words.length,
      weightedRawWords: casual.words.length,
      weightedDensePoints: strayDensePoints,
      denseTokenCount: strayCount,
      options: { discountFillers: false, easeTechnicalDensity: true },
    });
    expect(casualAdj.multiplier).toBe(1.0);
    expect(casualAdj.pacingCue).toBeNull();

    const dense = makeTimelineFromWords([
      'Remember',
      'that',
      'MVCC',
      'SQL',
      'serialization',
      'hits',
      '4.2ms',
      'p99',
      'inside',
      'useEffect',
      'hooks.',
    ]);
    const denseIdx = getContentDensityIndex(dense);
    expect(denseIdx.isMostlyAllCaps).toBe(false);
    let densePoints = 0;
    let denseCount = 0;
    for (let i = 0; i < dense.words.length; i += 1) {
      if (denseIdx.densityScore[i] > 0) {
        densePoints += denseIdx.densityScore[i];
        denseCount += 1;
      }
    }
    expect(denseCount).toBeGreaterThanOrEqual(5);

    const denseAdj = computeWindowSmartAdjustment({
      weightedEffWords: dense.words.length,
      weightedFillerEffWords: dense.words.length,
      weightedRawWords: dense.words.length,
      weightedDensePoints: densePoints,
      denseTokenCount: denseCount,
      options: { discountFillers: false, easeTechnicalDensity: true },
    });
    expect(denseAdj.multiplier).toBeGreaterThan(1.08);
    expect(denseAdj.multiplier).toBeLessThanOrEqual(1.18);
    expect(denseAdj.pacingCue).toBe('dense');
  });

  it('disables acronym density scoring on ALL-CAPS subtitle tracks', () => {
    const allCaps = makeTimelineFromWords([
      'WELCOME',
      'EVERYONE',
      'BACK',
      'TO',
      'ANOTHER',
      'EPISODE',
      'ABOUT',
      'COOKING',
      'PASTA',
      'TODAY',
    ]);
    const idx = getContentDensityIndex(allCaps);
    expect(idx.isMostlyAllCaps).toBe(true);
    expect(Array.from(idx.densityScore).every((s) => s === 0)).toBe(true);
  });

  it('keeps acronym scoring active on mixed-case YouTube ASR lectures with many lowercase words and >= 6 acronyms', () => {
    const asrLecture = makeTimelineFromWords([
      'in',
      'this',
      'lecture',
      'we',
      'explain',
      'how',
      'your',
      'API',
      'sends',
      'JSON',
      'over',
      'HTTP',
      'into',
      'the',
      'SQL',
      'store',
      'while',
      'the',
      'CPU',
      'and',
      'GPU',
      'share',
      'work',
      'across',
      'TCP',
      'and',
      'TLS',
      'with',
      'minimal',
      'latency.',
    ]);
    const idx = getContentDensityIndex(asrLecture);
    expect(idx.isMostlyAllCaps).toBe(false);
    // API (7), JSON (9), HTTP (11), SQL (14), CPU (18), GPU (20), TCP (24), TLS (26)
    expect(idx.densityScore[7]).toBeCloseTo(0.85, 2);
    expect(idx.densityScore[14]).toBeCloseTo(0.85, 2);
    expect(idx.densityScore[26]).toBeCloseTo(0.85, 2);
  });
});
