import { SpeedController } from './speed-controller';
import { clamp, DurationForecast, TodayJrSettings, TranscriptTimeline } from './types';

const MAX_FORECAST_BUCKETS = 3600;

export interface DurationForecastTable {
  videoDurationSec: number;
  stepSec: number;
  numBuckets: number;
  cumWallSec: Float64Array;
}

/**
 * Precomputes cumulative wall-clock playback seconds across bounded video buckets
 * using `SpeedController`, enabling O(1) remaining-time and finish-time predictions.
 */
export function buildDurationForecastTable(
  timeline: TranscriptTimeline | null,
  videoDurationSec: number,
  settings: TodayJrSettings,
): DurationForecastTable | null {
  if (
    !timeline ||
    timeline.words.length === 0 ||
    !Number.isFinite(videoDurationSec) ||
    videoDurationSec <= 0
  ) {
    return null;
  }

  const numBuckets = Math.min(MAX_FORECAST_BUCKETS, Math.max(1, Math.ceil(videoDurationSec)));
  const stepSec = videoDurationSec / numBuckets;
  const cumWallSec = new Float64Array(numBuckets + 1);

  const sim = new SpeedController({ ...settings, enabled: true });
  sim.setTimeline(timeline);

  let prevRate = 1.0;
  for (let i = 0; i < numBuckets; i += 1) {
    const tMid = (i + 0.5) * stepSec;
    const estDtWall = stepSec / Math.max(0.1, prevRate);
    const tick = i === 0 ? sim.onSeek(tMid) : sim.tick(tMid, Math.min(1.0, estDtWall));
    const rate = clamp(tick.appliedRate, 0.1, 4.0);
    prevRate = rate;
    cumWallSec[i + 1] = cumWallSec[i] + stepSec / rate;
  }

  return {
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
  const safeTime = Number.isFinite(currentTimeSec) ? currentTimeSec : 0;
  const t = clamp(safeTime, 0, table.videoDurationSec);
  const exactBucket = t / table.stepSec;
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
      predictedTotalWallSec > 0 ? table.videoDurationSec / predictedTotalWallSec : 1.0,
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
 */
export function formatClockRemaining(sec: number): string {
  const abs = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const remSec = abs % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
  }
  return `${mins}:${String(remSec).padStart(2, '0')}`;
}

/**
 * Formats a compact duration delta (`45s`, `3m 33s`, `1h 42m`), preserving sign.
 */
export function formatCompactSaved(sec: number): string {
  const safe = Number.isFinite(sec) ? sec : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(Math.round(safe));
  if (abs < 60) return `${sign}${abs}s`;
  if (abs < 3600) {
    const mins = Math.floor(abs / 60);
    const rem = abs % 60;
    return rem === 0 ? `${sign}${mins}m` : `${sign}${mins}m ${rem}s`;
  }
  const totalMins = Math.round(abs / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins === 0 ? `${sign}${hrs}h` : `${sign}${hrs}h ${mins}m`;
}

/**
 * Formats cumulative time saved for the compact popup stats bar (`24m`, `2h 15m`, `14.5h`).
 */
export function formatShortStat(sec: number): string {
  const safe = Number.isFinite(sec) ? sec : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(Math.round(safe));
  if (abs < 60) return `${sign}${abs}s`;
  if (abs < 600) {
    const mins = Math.floor(abs / 60);
    const rem = abs % 60;
    return rem === 0 ? `${sign}${mins}m` : `${sign}${mins}m ${rem}s`;
  }
  if (abs < 3600) {
    return `${sign}${Math.round(abs / 60)}m`;
  }
  if (abs < 36000) {
    const totalMins = Math.round(abs / 60);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return mins === 0 ? `${sign}${hrs}h` : `${sign}${hrs}h ${mins}m`;
  }
  const hoursStr = (abs / 3600).toFixed(1).replace(/\.0$/, '');
  return `${sign}${hoursStr}h`;
}

/**
 * Formats remaining time saved/added relative to 1.0x (`-3m 33s` saved or `+1m 10s` slowed).
 */
export function formatSavedDeltaLabel(savedSec: number): string {
  if (!Number.isFinite(savedSec)) return '0s';
  if (savedSec >= 1) return `-${formatCompactSaved(savedSec)}`;
  if (savedSec <= -1) return `+${formatCompactSaved(Math.abs(savedSec))}`;
  return '0s';
}

/**
 * Formats projected finish wall-clock time (`1:31 PM`).
 */
export function formatFinishTime(remainingWallSec: number, nowMs = Date.now()): string {
  const safeRem = Number.isFinite(remainingWallSec) ? Math.max(0, remainingWallSec) : 0;
  return new Date(nowMs + safeRem * 1000).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}
