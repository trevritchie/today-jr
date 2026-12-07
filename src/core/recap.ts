import { extractRecapSnippet } from './transcript-search';
import { clamp, TranscriptTimeline } from './types';

export interface SlowRecapState {
  returnAtSec: number;
  recapRate: number;
}

export interface SlowRecapPlan {
  targetSec: number;
  returnAtSec: number;
  recapRate: number;
  recapSnippet: string | null;
  toastTitle: string;
  toastOptions?: { quote: string; durationMs: number };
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

/**
 * Computes recap seek targets, contextual caption snippet, and toast duration cleanly.
 */
export function buildSlowRecapPlan(params: {
  timeline: TranscriptTimeline | null;
  currentTimeSec: number;
  backSec: number;
  returnAtSec: number;
  recapRate: number;
}): SlowRecapPlan {
  const { timeline, currentTimeSec, backSec, returnAtSec, recapRate } = params;
  const targetSec = Math.max(0, currentTimeSec - backSec);
  const recapSnippet = extractRecapSnippet(timeline, targetSec, returnAtSec);
  const wallMs = Math.max(
    3200,
    Math.min(9000, Math.round(((returnAtSec - targetSec) / Math.max(0.5, recapRate)) * 1000)),
  );
  const toastTitle = `Recap ${backSec}s · ${recapRate.toFixed(2)}×`;

  return {
    targetSec,
    returnAtSec,
    recapRate,
    recapSnippet,
    toastTitle,
    ...(recapSnippet ? { toastOptions: { quote: recapSnippet, durationMs: wallMs } } : {}),
  };
}
