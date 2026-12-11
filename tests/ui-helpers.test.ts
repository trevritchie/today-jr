import { describe, expect, it } from 'vitest';
import { OPTIMAL_LEARNING_WPM } from '../src/core/types';
import {
  computeToolbarBadgeState,
  describeSilenceMode,
  isOptimalLearningWpm,
  PACE_PRESETS,
  resolveDualSpeedBounds,
  resolveDualThumbZIndices,
  sliderFillPercent,
} from '../src/core/ui-helpers';

describe('sliderFillPercent', () => {
  it('computes clamped 0-100 fill percentages', () => {
    expect(sliderFillPercent(200, 100, 360)).toBeCloseTo(38.46, 1);
    expect(sliderFillPercent(80, 100, 360)).toBe(0);
    expect(sliderFillPercent(500, 100, 360)).toBe(100);
  });
});

describe('resolveDualSpeedBounds', () => {
  it('clamps minSpeed and maxSpeed and computes axis percentages on [0.10x, 4.00x]', () => {
    const res = resolveDualSpeedBounds('min', 0.5, 2.5);
    expect(res.minSpeed).toBe(0.5);
    expect(res.maxSpeed).toBe(2.5);
    expect(res.minPct).toBeCloseTo((0.4 / 3.9) * 100, 2);
    expect(res.maxPct).toBeCloseTo((2.4 / 3.9) * 100, 2);

    const extremeMin = resolveDualSpeedBounds('min', 0.1, 2.5);
    expect(extremeMin.minSpeed).toBe(0.1);
    expect(extremeMin.minPct).toBe(0);
  });

  it('prevents thumb crossover when dragging min past max or max below min', () => {
    const minClamped = resolveDualSpeedBounds('min', 1.9, 1.4);
    expect(minClamped.minSpeed).toBe(1.4);
    expect(minClamped.maxSpeed).toBe(1.4);

    const maxClamped = resolveDualSpeedBounds('max', 1.6, 1.1);
    expect(maxClamped.minSpeed).toBe(1.6);
    expect(maxClamped.maxSpeed).toBe(1.6);
  });

  it('enforces domain ceiling on minSpeed (2.00x), floor (0.10x), and floor on maxSpeed (1.00x)', () => {
    const highMin = resolveDualSpeedBounds('min', 3.1, 3.5);
    expect(highMin.minSpeed).toBe(2.0);
    expect(highMin.maxSpeed).toBe(3.5);

    const lowMin = resolveDualSpeedBounds('min', 0.02, 2.5);
    expect(lowMin.minSpeed).toBe(0.1);

    const lowMax = resolveDualSpeedBounds('max', 0.3, 0.75);
    expect(lowMax.minSpeed).toBe(0.3);
    expect(lowMax.maxSpeed).toBe(1.0);
  });
});

describe('describeSilenceMode', () => {
  it('returns plain-English descriptions for each mode', () => {
    expect(describeSilenceMode('natural', 2.2)).toContain('1.0×');
    expect(describeSilenceMode('hold', 2.2)).toContain('steady');
    expect(describeSilenceMode('boost', 2.45)).toContain('dead air at 2.45×');
  });
});

describe('optimal learning WPM helpers', () => {
  it('keeps colliding dual-range thumbs accessible in z-order', () => {
    expect(resolveDualThumbZIndices(0.5, 2.5)).toEqual({ minZ: '3', maxZ: '3' });
    expect(resolveDualThumbZIndices(2.0, 2.0)).toEqual({ minZ: '4', maxZ: '2' });
    expect(resolveDualThumbZIndices(1.0, 1.0)).toEqual({ minZ: '2', maxZ: '4' });
  });

  it('uses 190 WPM as the learning research sweet spot and defines clear presets', () => {
    expect(OPTIMAL_LEARNING_WPM).toBe(190);
    expect(isOptimalLearningWpm(190)).toBe(true);
    expect(isOptimalLearningWpm(200)).toBe(false);
    expect(PACE_PRESETS.map((p) => ({ wpm: p.wpm, label: p.label }))).toEqual([
      { wpm: 155, label: 'Relaxed' },
      { wpm: 190, label: 'Study' },
      { wpm: 235, label: 'Brisk' },
      { wpm: 270, label: 'Rapid' },
    ]);
  });

  it('formats toolbar badge to 1 decimal with 0.1x hysteresis and handles bypass states', () => {
    expect(computeToolbarBadgeState(true, true, 'slow_recap', 0.85)).toEqual({
      text: '0.9',
      active: false,
      displayedRate: 0.9,
    });
    expect(computeToolbarBadgeState(true, true, 'category_ignored', 1.0)).toEqual({
      text: '1.0',
      active: false,
      displayedRate: 1.0,
    });

    // Holds 1.2 across 0.05x jitters (1.25x, 1.15x) until a full 0.1x move (1.30x)
    const first = computeToolbarBadgeState(true, true, 'speaking', 1.2, null);
    expect(first).toEqual({ text: '1.2', active: true, displayedRate: 1.2 });
    expect(computeToolbarBadgeState(true, true, 'speaking', 1.25, first.displayedRate)).toEqual({
      text: '1.2',
      active: true,
      displayedRate: 1.2,
    });
    expect(computeToolbarBadgeState(true, true, 'speaking', 1.15, first.displayedRate)).toEqual({
      text: '1.2',
      active: true,
      displayedRate: 1.2,
    });
    expect(computeToolbarBadgeState(true, true, 'speaking', 1.3, first.displayedRate)).toEqual({
      text: '1.3',
      active: true,
      displayedRate: 1.3,
    });
  });
});
