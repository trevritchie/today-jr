import { clamp } from './types';

export interface SlowRecapState {
  returnAtSec: number;
  recapRate: number;
}

/**
 * Computes a temporary Slow-Mo Recap playback rate that is always noticeably slower than the
 * current speed: uses `configuredRecapSpeed` when currently faster, else steps down to 85%
 * of current speed (floored at 0.50x).
 */
export function computeRecapRate(currentAppliedRate: number, configuredRecapSpeed: number): number {
  const safeConfigured = clamp(Math.round(configuredRecapSpeed * 20) / 20, 0.5, 1.25);
  const safeCurrent =
    Number.isFinite(currentAppliedRate) && currentAppliedRate > 0 ? currentAppliedRate : 1.0;

  if (safeCurrent > safeConfigured + 0.05) {
    return Number(safeConfigured.toFixed(2));
  }

  const stepped = Math.round((Math.min(safeCurrent, safeConfigured) * 0.85) / 0.05) * 0.05;
  return Number(clamp(stepped, 0.5, safeConfigured).toFixed(2));
}
