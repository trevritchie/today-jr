import { SpeedController } from './speed-controller';
import { clamp, DurationForecast, TodayJrSettings, TranscriptTimeline } from './types';

export {
  formatClockRemaining,
  formatCompactSaved,
  formatFinishTime,
  formatSavedDeltaLabel,
  formatShortStat,
} from './time-format';

const MAX_FORECAST_BUCKETS = 14400;
/**
 * Media seconds per forecast bucket. Matches the live 250ms tick cadence so the single-step
 * rate cap and slew limits behave in the simulation exactly as they do during playback.
 */
const TARGET_BUCKET_STEP_SEC = 0.25;

export interface DurationForecastTable {
  startTimeSec: number;
  videoDurationSec: number;
  stepSec: number;
  numBuckets: number;
  cumWallSec: Float64Array;
}

export interface ForecastBuildOptions {
  startTimeSec?: number;
  maxBuckets?: number;
}

/**
 * Precomputes cumulative wall-clock playback seconds across bounded video buckets
 * using `SpeedController`, enabling O(1) remaining-time and finish-time predictions.
 */
export function buildDurationForecastTable(
  timeline: TranscriptTimeline | null,
  videoDurationSec: number,
  settings: TodayJrSettings,
  options?: ForecastBuildOptions,
): DurationForecastTable | null {
  if (
    !timeline ||
    timeline.words.length === 0 ||
    !Number.isFinite(videoDurationSec) ||
    videoDurationSec <= 0
  ) {
    return null;
  }

  const rawStart =
    typeof options?.startTimeSec === 'number' && Number.isFinite(options.startTimeSec)
      ? options.startTimeSec
      : 0;
  const startTimeSec = clamp(rawStart, 0, Math.max(0, videoDurationSec - 0.1));
  const spanSec = videoDurationSec - startTimeSec;
  const bucketCap = clamp(
    Math.round(options?.maxBuckets ?? MAX_FORECAST_BUCKETS),
    1,
    MAX_FORECAST_BUCKETS,
  );
  const numBuckets = Math.min(bucketCap, Math.max(1, Math.ceil(spanSec / TARGET_BUCKET_STEP_SEC)));
  const stepSec = spanSec / numBuckets;
  const cumWallSec = new Float64Array(numBuckets + 1);

  const sim = new SpeedController({ ...settings, enabled: true });
  sim.setTimeline(timeline);

  let prevRate = 1.0;
  for (let i = 0; i < numBuckets; i += 1) {
    const tMid = startTimeSec + (i + 0.5) * stepSec;
    const estDtWall = stepSec / Math.max(0.1, prevRate);
    const tick = i === 0 ? sim.onSeek(tMid) : sim.tick(tMid, estDtWall);
    const rate = clamp(tick.appliedRate, 0.1, 4.0);
    prevRate = rate;
    cumWallSec[i + 1] = cumWallSec[i] + stepSec / rate;
  }

  return {
    startTimeSec,
    videoDurationSec,
    stepSec,
    numBuckets,
    cumWallSec,
  };
}

/**
 * Queries predicted remaining wall time and time saved at `currentTimeSec` in O(1).
 */
export function queryDurationForecast(
  table: DurationForecastTable,
  currentTimeSec: number,
): DurationForecast {
  const safeTime = Number.isFinite(currentTimeSec) ? currentTimeSec : table.startTimeSec;
  const t = clamp(safeTime, table.startTimeSec, table.videoDurationSec);
  const exactBucket = (t - table.startTimeSec) / table.stepSec;
  const loIdx = clamp(Math.floor(exactBucket), 0, table.numBuckets);
  const hiIdx = Math.min(table.numBuckets, loIdx + 1);
  const frac = clamp(exactBucket - loIdx, 0, 1);

  const elapsedWall =
    table.cumWallSec[loIdx] + (table.cumWallSec[hiIdx] - table.cumWallSec[loIdx]) * frac;
  const predictedTotalWallSec = table.cumWallSec[table.numBuckets];
  const predictedRemainingWallSec = Math.max(0, predictedTotalWallSec - elapsedWall);
  const rawRemainingSec = Math.max(0, table.videoDurationSec - t);

  return {
    videoDurationSec: table.videoDurationSec,
    rawRemainingSec,
    predictedRemainingWallSec,
    predictedTotalWallSec,
    predictedRemainingSavedSec: rawRemainingSec - predictedRemainingWallSec,
    predictedTotalSavedSec: table.videoDurationSec - predictedTotalWallSec,
    effectiveAverageRate:
      predictedTotalWallSec > 0
        ? (table.videoDurationSec - table.startTimeSec) / predictedTotalWallSec
        : 1.0,
    isApproximate: false,
  };
}

/**
 * Builds an approximate forecast for constant-speed states (manual override or no-captions fallback).
 */
export function buildConstantRateForecast(
  videoDurationSec: number,
  currentTimeSec: number,
  rate: number,
): DurationForecast | null {
  if (
    !Number.isFinite(videoDurationSec) ||
    videoDurationSec <= 0 ||
    !Number.isFinite(rate) ||
    rate <= 0
  ) {
    return null;
  }

  const safeRate = clamp(rate, 0.1, 4.0);
  const safeTime = Number.isFinite(currentTimeSec) ? currentTimeSec : 0;
  const t = clamp(safeTime, 0, videoDurationSec);
  const rawRemainingSec = Math.max(0, videoDurationSec - t);
  const predictedTotalWallSec = videoDurationSec / safeRate;
  const predictedRemainingWallSec = rawRemainingSec / safeRate;

  return {
    videoDurationSec,
    rawRemainingSec,
    predictedRemainingWallSec,
    predictedTotalWallSec,
    predictedRemainingSavedSec: rawRemainingSec - predictedRemainingWallSec,
    predictedTotalSavedSec: videoDurationSec - predictedTotalWallSec,
    effectiveAverageRate: safeRate,
    isApproximate: true,
  };
}

/**
 * Formats seconds as a playback clock (`10:42` or `1:04:18`).
 * Time format helpers live in `src/core/time-format.ts` and are re-exported above.
 */
