import {
  clamp,
  ControllerStatus,
  OPTIMAL_LEARNING_WPM,
  PaceResponsiveness,
  SilenceMode,
} from './types';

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
    label: 'Study',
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

/**
 * Returns true when interactive Fit-to-Time and duration-forecast controls apply to playback.
 */
export function isForecastControllable(
  enabled: boolean,
  status: ControllerStatus | undefined,
): boolean {
  return (
    enabled &&
    status !== 'disabled' &&
    status !== 'channel_ignored' &&
    status !== 'category_ignored' &&
    status !== 'music_bypass' &&
    status !== 'ad_bypass'
  );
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

export function computeToolbarBadgeState(
  showToolbarBadge: boolean,
  enabled: boolean,
  status: ControllerStatus,
  appliedRate: number,
  previousDisplayedRate: number | null = null,
): { text: string; active: boolean; displayedRate: number | null } {
  if (!showToolbarBadge || !enabled || status === 'disabled' || status === 'idle') {
    return { text: '', active: false, displayedRate: null };
  }
  if (
    status === 'channel_ignored' ||
    status === 'category_ignored' ||
    status === 'music_bypass' ||
    status === 'ad_bypass'
  ) {
    return { text: '1.0', active: false, displayedRate: 1.0 };
  }
  const shouldUpdate =
    previousDisplayedRate === null || Math.abs(appliedRate - previousDisplayedRate) >= 0.1 - 1e-6;
  const displayedRate = shouldUpdate
    ? Number((Math.round(appliedRate * 10) / 10).toFixed(1))
    : previousDisplayedRate;
  const text = displayedRate.toFixed(1);
  if (status === 'slow_recap') {
    return { text, active: false, displayedRate };
  }
  const active =
    status === 'speaking' ||
    status === 'short_pause' ||
    status === 'silence_hold' ||
    status === 'silence_boost' ||
    status === 'pre_brake';
  return { text, active, displayedRate };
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

/**
 * Returns plain-English user explanation for each Pace Responsiveness profile.
 */
export function describeResponsiveness(mode: PaceResponsiveness): string {
  switch (mode) {
    case 'steady':
      return 'Fewer speed shifts with a wider stability buffer for calmer listening.';
    case 'snappy':
      return 'Tighter lock-on that adapts faster across quick speaker changes.';
    case 'balanced':
    default:
      return 'Smooth, natural adaptation that tracks speakers without jarring jumps.';
  }
}
