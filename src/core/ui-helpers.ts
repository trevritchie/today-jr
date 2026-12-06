import { clamp, OPTIMAL_LEARNING_WPM, SilenceMode } from './types';

export const SPEED_AXIS_MIN = 0.1;
export const SPEED_AXIS_MAX = 4.0;
export const MIN_SPEED_LIMIT = 2.0;
export const MAX_SPEED_FLOOR = 1.0;

export const PACE_PRESETS = [
  {
    wpm: 155,
    label: 'Relaxed',
    hint: '155 WPM - Audiobook & note-taking cadence for dense or unfamiliar material',
  },
  {
    wpm: OPTIMAL_LEARNING_WPM,
    label: 'Optimal',
    hint: '190 WPM - Learning & retention sweet spot: curbs mind-wandering without cognitive overload',
  },
  {
    wpm: 235,
    label: 'Brisk',
    hint: '235 WPM - Matches average adult silent non-fiction reading speed (~238 WPM)',
  },
  {
    wpm: 270,
    label: 'Rapid',
    hint: '270 WPM - Maximum empirically unimpaired listening rate before comprehension drops',
  },
] as const;

export function isOptimalLearningWpm(wpm: number): boolean {
  return Math.round(wpm) === OPTIMAL_LEARNING_WPM;
}

export interface DualSpeedBoundsResult {
  minSpeed: number;
  maxSpeed: number;
  minPct: number;
  maxPct: number;
}

function roundStep(value: number, step = 0.05): number {
  return Number((Math.round(value / step) * step).toFixed(2));
}

/**
 * Computes clamped 0..100 slider fill percentage for CSS `--fill-pct`.
 */
export function sliderFillPercent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}

/**
 * Resolves unified dual-thumb speed bounds on the shared [0.50x, 4.00x] axis,
 * enforcing domain caps (`min <= 2.00`, `max >= 1.00`) and preventing thumb crossover.
 */
export function resolveDualSpeedBounds(
  changed: 'min' | 'max',
  rawMin: number,
  rawMax: number,
): DualSpeedBoundsResult {
  let minSpeed = roundStep(clamp(rawMin, SPEED_AXIS_MIN, MIN_SPEED_LIMIT));
  let maxSpeed = roundStep(clamp(rawMax, MAX_SPEED_FLOOR, SPEED_AXIS_MAX));

  if (changed === 'min') {
    minSpeed = Math.min(minSpeed, maxSpeed);
  } else {
    maxSpeed = Math.max(maxSpeed, minSpeed);
  }

  return {
    minSpeed,
    maxSpeed,
    minPct: sliderFillPercent(minSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX),
    maxPct: sliderFillPercent(maxSpeed, SPEED_AXIS_MIN, SPEED_AXIS_MAX),
  };
}

/**
 * Computes stacking order for overlapping dual-range slider inputs so the movable thumb stays on top.
 */
export function resolveDualThumbZIndices(
  minSpeed: number,
  maxSpeed: number,
): { minZ: string; maxZ: string } {
  if (minSpeed >= maxSpeed - 0.05) {
    if (minSpeed >= MIN_SPEED_LIMIT) {
      return { minZ: '4', maxZ: '2' };
    }
    return { minZ: '2', maxZ: '4' };
  }
  return { minZ: '3', maxZ: '3' };
}

/**
 * Returns plain-English user explanation for each silence behavior option.
 */
export function describeSilenceMode(mode: SilenceMode, boostSpeed: number): string {
  switch (mode) {
    case 'hold':
      return 'Keeps your current speech speed steady through pauses.';
    case 'boost':
      return `Skips through dead air at ${boostSpeed.toFixed(2)}×, braking before speech resumes.`;
    case 'natural':
    default:
      return 'Smoothly settles to 1.0× during pauses over 3 seconds.';
  }
}
