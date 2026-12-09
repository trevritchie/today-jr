import { describe, expect, it } from 'vitest';
import { buildBuiltinArchetypes } from './benchmark/archetypes';
import { compareSmartPacing, computeBenchmarkMetrics } from './benchmark/metrics';
import { simulateFixture } from './benchmark/simulator';

describe('quantitative pacing & smoothness SLOs across video archetypes', () => {
  const archetypes = buildBuiltinArchetypes();
  const byArchetype = new Map(archetypes.map((f) => [f.archetype, f]));

  it('keeps unclamped WPM error, single-step jumps, reversals baseline, and forecast error bounded on default & steady profiles', () => {
    for (const fixture of archetypes) {
      const sim = simulateFixture(fixture, 'default');
      const m = computeBenchmarkMetrics(sim);

      if (fixture.category === 'Music') {
        expect(m.musicVideoLeakPct, `${fixture.archetype} music leak`).toBe(0);
        continue;
      }

      if (m.unclampedWindowCount > 0 && m.unclampedMaePct !== null) {
        const maeCap = fixture.archetype === 'podcast-two-speakers' ? 12.5 : 8.5;
        expect(m.unclampedMaePct, `${fixture.archetype} WPM MAE%`).toBeLessThanOrEqual(maeCap);
      }
      // Tracked baseline bound: balanced hysteresis (0.04 <= STEP_SIZE 0.05) causes chatter;
      // steady (hysteresis 0.07 > 0.05) keeps reversals low (checked below).
      expect(m.reversalsPerMin, `${fixture.archetype} reversals/min`).toBeLessThanOrEqual(30);
      expect(m.maxSingleStepSpeech, `${fixture.archetype} max single step`).toBeLessThanOrEqual(
        0.055,
      );
      if (m.forecastErrorPct !== null) {
        expect(m.forecastErrorPct, `${fixture.archetype} forecast error%`).toBeLessThanOrEqual(2.5);
      }
    }

    const capsSteady = computeBenchmarkMetrics(
      simulateFixture(byArchetype.get('all-caps-casual')!, 'steady'),
    );
    expect(capsSteady.reversalsPerMin, 'steady all-caps reversals/min').toBeLessThanOrEqual(2.0);
  });

  it('bypasses in-video [Music] interludes cleanly in documentary footage', () => {
    const doc = byArchetype.get('documentary-music-interludes')!;
    const m = computeBenchmarkMetrics(simulateFixture(doc, 'default'));
    expect(m.musicCueLeakPct).not.toBeNull();
    expect(m.musicCueLeakPct!).toBeLessThanOrEqual(3.0);
  });

  it('compresses long gaming silences in boost mode without clipping opening syllables', () => {
    const gaming = byArchetype.get('gaming-long-pauses')!;
    const m = computeBenchmarkMetrics(simulateFixture(gaming, 'boost'));
    expect(m.pauseCount).toBeGreaterThanOrEqual(8);
    expect(m.clippedEntryPct).not.toBeNull();
    expect(m.clippedEntryPct!).toBeLessThanOrEqual(10.0);
    expect(m.actualWallSec).toBeLessThan(m.totalDurationSec * 0.85);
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
  });
});
