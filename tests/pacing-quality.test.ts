import { describe, expect, it } from 'vitest';
import { buildAllArchetypes } from './benchmark/catalog';
import { compareSmartPacing, computeBenchmarkMetrics } from './benchmark/metrics';
import { simulateFixture } from './benchmark/simulator';

describe('quantitative pacing & smoothness SLOs across video archetypes', () => {
  const archetypes = buildAllArchetypes();
  const byArchetype = new Map(archetypes.map((f) => [f.archetype, f]));

  it('keeps unclamped WPM error, single-step jumps, reversals, and forecast error within SLOs on default & steady profiles', () => {
    for (const fixture of archetypes) {
      const sim = simulateFixture(fixture, 'default');
      const m = computeBenchmarkMetrics(sim);

      if (fixture.category === 'Music') {
        expect(m.musicVideoLeakPct, `${fixture.archetype} music leak`).toBe(0);
        continue;
      }

      if (m.unclampedWindowCount > 0 && m.unclampedMaePct !== null) {
        const maeCap =
          fixture.archetype === 'podcast-two-speakers'
            ? 10.0
            : fixture.archetype === 'fast-tech-review'
              ? 9.0
              : 7.5;
        expect(m.unclampedMaePct, `${fixture.archetype} WPM MAE%`).toBeLessThanOrEqual(maeCap);
      }
      const revCap = 1.5;
      expect(m.reversalsPerMin, `${fixture.archetype} reversals/min`).toBeLessThanOrEqual(revCap);
      expect(m.maxSingleStepSpeech, `${fixture.archetype} max single step`).toBeLessThanOrEqual(
        0.055,
      );
      if (m.forecastErrorPct !== null) {
        const forecastCap = 1.0;
        expect(m.forecastErrorPct, `${fixture.archetype} forecast error%`).toBeLessThanOrEqual(
          forecastCap,
        );
      }
    }

    const capsSteady = computeBenchmarkMetrics(
      simulateFixture(byArchetype.get('all-caps-casual')!, 'steady'),
    );
    expect(capsSteady.reversalsPerMin, 'steady all-caps reversals/min').toBeLessThanOrEqual(2.0);

    const slowSteady = computeBenchmarkMetrics(
      simulateFixture(byArchetype.get('slow-deliberate-lecture')!, 'steady'),
    );
    expect(slowSteady.reversalsPerMin, 'steady slow lecture reversals/min').toBeLessThanOrEqual(
      2.0,
    );
  });

  it('bypasses in-video [Music] interludes cleanly in documentary and video-essay boost footage', () => {
    const doc = byArchetype.get('documentary-music-interludes')!;
    const m = computeBenchmarkMetrics(simulateFixture(doc, 'default'));
    expect(m.musicCueLeakPct).not.toBeNull();
    expect(m.musicCueLeakPct!).toBeLessThanOrEqual(3.0);

    const essayBoost = computeBenchmarkMetrics(
      simulateFixture(byArchetype.get('video-essay-music-bookends')!, 'boost'),
    );
    expect(essayBoost.musicCueLeakPct).not.toBeNull();
    expect(essayBoost.musicCueLeakPct!).toBeLessThanOrEqual(1.0);
  });

  it('compresses long silences in boost mode without clipping opening syllables', () => {
    const gaming = byArchetype.get('gaming-long-pauses')!;
    const m = computeBenchmarkMetrics(simulateFixture(gaming, 'boost'));
    expect(m.pauseCount).toBeGreaterThanOrEqual(8);
    expect(m.clippedEntryPct).not.toBeNull();
    expect(m.clippedEntryPct!).toBeLessThanOrEqual(10.0);
    expect(m.actualWallSec).toBeLessThan(m.totalDurationSec * 0.85);

    const cooking = byArchetype.get('cooking-sparse-walkthrough')!;
    const c = computeBenchmarkMetrics(simulateFixture(cooking, 'boost'));
    expect(c.clippedEntryPct).not.toBeNull();
    expect(c.clippedEntryPct!).toBeLessThanOrEqual(5.0);
    expect(c.actualWallSec).toBeLessThan(c.totalDurationSec * 0.85);
  });

  it('eases pace on dense technical segments, speeds through fillers, and ignores ALL-CAPS', () => {
    const science = byArchetype.get('science-dense')!;
    const scienceCmp = compareSmartPacing(
      simulateFixture(science, 'default'),
      simulateFixture(science, 'smart'),
    );
    expect(scienceCmp.denseWindowCount).toBeGreaterThanOrEqual(1);
    expect(scienceCmp.denseWindowDeltaWpm).not.toBeNull();
    expect(scienceCmp.denseWindowDeltaWpm!).toBeLessThan(-2);

    const vlog = byArchetype.get('filler-heavy-vlog')!;
    const vlogCmp = compareSmartPacing(
      simulateFixture(vlog, 'default'),
      simulateFixture(vlog, 'smart'),
    );
    expect(vlogCmp.fillerWindowCount).toBeGreaterThanOrEqual(1);
    expect(vlogCmp.fillerWindowDeltaWpm).not.toBeNull();
    expect(vlogCmp.fillerWindowDeltaWpm!).toBeGreaterThan(1);

    const caps = byArchetype.get('all-caps-casual')!;
    const capsCmp = compareSmartPacing(
      simulateFixture(caps, 'default'),
      simulateFixture(caps, 'smart'),
    );
    expect(capsCmp.allCapsFalseDensePct).toBe(0);

    const coding = byArchetype.get('coding-tutorial')!;
    const codingCmp = compareSmartPacing(
      simulateFixture(coding, 'default'),
      simulateFixture(coding, 'smart'),
    );
    expect(codingCmp.denseWindowCount).toBeGreaterThanOrEqual(1);
    expect(codingCmp.denseWindowDeltaWpm).not.toBeNull();
    expect(codingCmp.denseWindowDeltaWpm!).toBeLessThan(-1);
  });

  it('keeps default settings close to 190 WPM on common content and leaves on-target speakers near 1.0x', () => {
    for (const slug of [
      'narrated-explainer',
      'screencast-tutorial',
      'news-broadcast',
      'storytelling-ramp',
      'rapid-reaction-stream',
      'dramatic-micro-pauses',
      'asr-jitter-heavy',
      'short-clip',
      'cold-open-silence',
      'caption-dropout',
      'rapid-speaker-swaps',
      'sponsor-read-fast',
      'numbers-and-acronyms',
      'very-long-lecture',
      'slow-start-fast-finish',
    ]) {
      const m = computeBenchmarkMetrics(simulateFixture(byArchetype.get(slug)!, 'default'));
      expect(m.deliveredEffWpmMean, `${slug} delivered WPM`).not.toBeNull();
      expect(Math.abs(m.deliveredEffWpmMean! - 190), `${slug} WPM error`).toBeLessThanOrEqual(8);
      expect(m.within15PctShare!, `${slug} within 15%`).toBeGreaterThanOrEqual(0.9);
    }

    const onTarget = computeBenchmarkMetrics(
      simulateFixture(byArchetype.get('already-at-target')!, 'default'),
    );
    expect(onTarget.effectiveAvgRate).toBeGreaterThanOrEqual(0.9);
    expect(onTarget.effectiveAvgRate).toBeLessThanOrEqual(1.1);
    expect(onTarget.p95Swing3s).toBeLessThanOrEqual(0.1);
  });
});
