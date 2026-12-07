import { buildDurationForecastTable, queryDurationForecast } from './duration-predictor';
import { formatCompactSaved } from './time-format';
import { FitToTimeResult, TodayJrSettings, TranscriptTimeline } from './types';

export type TargetTimeParseResult =
  | { ok: true; targetRemainingSec: number; mode: 'duration' | 'clock' }
  | { ok: false; error: string };

export interface SuggestedFitChip {
  label: string;
  targetSec: number;
}

const MAX_TARGET_DURATION_SEC = 24 * 3600;
const CLOCK_ROLLOVER_WINDOW_MS = 18 * 3600 * 1000;
const PAST_CLOCK_GRACE_MS = 30_000;

const CLOCK_12H_RE = /^(?:(?:by|at|@)\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i;
const CLOCK_EXPLICIT_RE = /^(?:by|at|@)\s*(\d{1,2}):(\d{2})$/i;
const HMS_DURATION_RE = /^(\d+):(\d{1,2}):(\d{2})$/;
const MS_DURATION_RE = /^(\d+):(\d{2})$/;
const UNIT_DURATION_RE =
  /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds))?$/i;
const BARE_NUMBER_RE = /^\d+(?:\.\d+)?$/;

function buildLocalTimestamp(nowMs: number, hours24: number, minutes: number, addDays = 0): number {
  const dt = new Date(nowMs);
  dt.setHours(hours24, minutes, 0, 0);
  if (addDays !== 0) {
    dt.setDate(dt.getDate() + addDays);
  }
  return dt.getTime();
}

function parseClockTarget(trimmed: string, nowMs: number): TargetTimeParseResult | null {
  const m12 = CLOCK_12H_RE.exec(trimmed);
  if (m12) {
    const rawHour = Number(m12[1]);
    const mins = m12[2] !== undefined ? Number(m12[2]) : 0;
    const meridiem = m12[3].toLowerCase();
    if (rawHour < 1 || rawHour > 12 || mins < 0 || mins > 59) {
      return { ok: false, error: 'Invalid clock time.' };
    }
    let hours24 = rawHour % 12;
    if (meridiem === 'pm') hours24 += 12;

    let candidateMs = buildLocalTimestamp(nowMs, hours24, mins, 0);
    if (candidateMs <= nowMs - PAST_CLOCK_GRACE_MS) {
      const tomorrowMs = buildLocalTimestamp(nowMs, hours24, mins, 1);
      if (tomorrowMs - nowMs <= CLOCK_ROLLOVER_WINDOW_MS) {
        candidateMs = tomorrowMs;
      } else {
        return { ok: false, error: 'That clock time has already passed.' };
      }
    }
    return {
      ok: true,
      targetRemainingSec: Math.max(5, Math.round((candidateMs - nowMs) / 1000)),
      mode: 'clock',
    };
  }

  const mExp = CLOCK_EXPLICIT_RE.exec(trimmed);
  if (!mExp) return null;

  const rawHour = Number(mExp[1]);
  const mins = Number(mExp[2]);
  if (rawHour < 0 || rawHour > 23 || mins < 0 || mins > 59) {
    return { ok: false, error: 'Invalid clock time.' };
  }

  const candidates: number[] = [];
  if (rawHour >= 13 || rawHour === 0) {
    candidates.push(buildLocalTimestamp(nowMs, rawHour, mins, 0));
    candidates.push(buildLocalTimestamp(nowMs, rawHour, mins, 1));
  } else {
    const amHour = rawHour % 12;
    const pmHour = amHour + 12;
    candidates.push(buildLocalTimestamp(nowMs, amHour, mins, 0));
    candidates.push(buildLocalTimestamp(nowMs, pmHour, mins, 0));
    candidates.push(buildLocalTimestamp(nowMs, amHour, mins, 1));
  }

  const valid = candidates.find(
    (ts) => ts > nowMs - PAST_CLOCK_GRACE_MS && ts - nowMs <= CLOCK_ROLLOVER_WINDOW_MS,
  );
  if (valid === undefined) {
    return { ok: false, error: 'That clock time has already passed.' };
  }
  return {
    ok: true,
    targetRemainingSec: Math.max(5, Math.round((valid - nowMs) / 1000)),
    mode: 'clock',
  };
}

/**
 * Parses English duration expressions (`12m`, `12:30`, `1h 15m`, `45s`, `12`) or wall-clock
 * finish times (`3:30pm`, `by 15:30`) into remaining wall-clock seconds.
 */
export function parseTargetTimeInput(rawInput: string, nowMs = Date.now()): TargetTimeParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a duration (12m, 12:30) or finish time (3:30pm).' };
  }

  const clockResult = parseClockTarget(trimmed, nowMs);
  if (clockResult) return clockResult;

  let totalSec = -1;
  const hmsMatch = HMS_DURATION_RE.exec(trimmed);
  if (hmsMatch) {
    const hrs = Number(hmsMatch[1]);
    const mins = Number(hmsMatch[2]);
    const secs = Number(hmsMatch[3]);
    if (mins >= 60 || secs >= 60) {
      return { ok: false, error: 'Minutes and seconds must be under 60.' };
    }
    totalSec = hrs * 3600 + mins * 60 + secs;
  } else {
    const msMatch = MS_DURATION_RE.exec(trimmed);
    if (msMatch) {
      const mins = Number(msMatch[1]);
      const secs = Number(msMatch[2]);
      if (secs >= 60) {
        return { ok: false, error: 'Seconds must be under 60.' };
      }
      totalSec = mins * 60 + secs;
    } else if (BARE_NUMBER_RE.test(trimmed)) {
      totalSec = Math.round(Number(trimmed) * 60);
    } else {
      const unitMatch = UNIT_DURATION_RE.exec(trimmed);
      if (unitMatch && (unitMatch[1] || unitMatch[2] || unitMatch[3])) {
        const hrs = unitMatch[1] ? Number(unitMatch[1]) : 0;
        const mins = unitMatch[2] ? Number(unitMatch[2]) : 0;
        const secs = unitMatch[3] ? Number(unitMatch[3]) : 0;
        totalSec = Math.round(hrs * 3600 + mins * 60 + secs);
      }
    }
  }

  if (!Number.isFinite(totalSec) || totalSec <= 0) {
    return {
      ok: false,
      error: 'Enter a duration (12m, 12:30) or finish time (3:30pm).',
    };
  }
  if (totalSec > MAX_TARGET_DURATION_SEC) {
    return { ok: false, error: 'Enter a target duration of 24 hours or less.' };
  }

  return { ok: true, targetRemainingSec: Math.max(1, totalSec), mode: 'duration' };
}

/**
 * Generates up to 3 clean quick-pick target durations tailored to remaining video length.
 */
export function computeSuggestedFitChips(rawRemainingSec: number): SuggestedFitChip[] {
  if (!Number.isFinite(rawRemainingSec) || rawRemainingSec < 20) {
    return [];
  }

  const seenSec = new Set<number>();
  const chips: SuggestedFitChip[] = [];

  if (rawRemainingSec < 180) {
    const step = rawRemainingSec < 60 ? 5 : 15;
    for (const ratio of [0.8, 0.65, 0.5]) {
      const snapped = Math.max(5, Math.round((rawRemainingSec * ratio) / step) * step);
      if (snapped < rawRemainingSec - 2 && !seenSec.has(snapped)) {
        seenSec.add(snapped);
        chips.push({ label: formatCompactSaved(snapped), targetSec: snapped });
      }
    }
    return chips;
  }

  const rawMins = rawRemainingSec / 60;
  const snapStepMins = rawMins <= 20 ? 1 : rawMins <= 90 ? 5 : 10;
  for (const ratio of [0.78, 0.62, 0.48]) {
    const snappedMins = Math.max(1, Math.round((rawMins * ratio) / snapStepMins) * snapStepMins);
    const targetSec = snappedMins * 60;
    if (snappedMins < rawMins - 0.25 && !seenSec.has(targetSec)) {
      seenSec.add(targetSec);
      chips.push({ label: formatCompactSaved(targetSec), targetSec });
    }
  }
  return chips;
}

/**
 * Binary-searches integer `targetWpm` in `[80, 450]` so adaptive SpeedController pacing finishes
 * the remainder of the video as close as possible to `desiredRemainingWallSec` while respecting
 * `[minSpeed, maxSpeed]`, pause rules, and music `1.0x` spans.
 */
export function solveTargetWpmForDuration(
  timeline: TranscriptTimeline | null,
  videoDurationSec: number,
  currentTimeSec: number,
  baseSettings: TodayJrSettings,
  desiredRemainingWallSec: number,
): FitToTimeResult | null {
  if (
    !timeline ||
    timeline.words.length === 0 ||
    !Number.isFinite(videoDurationSec) ||
    videoDurationSec <= 0
  ) {
    return null;
  }

  const simStartSec = Math.max(0, currentTimeSec);
  const evalWpm = (wpm: number): number => {
    const table = buildDurationForecastTable(
      timeline,
      videoDurationSec,
      {
        ...baseSettings,
        enabled: true,
        targetWpm: wpm,
      },
      { startTimeSec: simStartSec, maxBuckets: 600 },
    );
    if (!table) return Math.max(0, videoDurationSec - currentTimeSec);
    return queryDurationForecast(table, currentTimeSec).predictedRemainingWallSec;
  };

  const goal = Math.max(1, desiredRemainingWallSec);
  const fastestSec = evalWpm(450);
  if (goal <= fastestSec + 0.5) {
    return {
      targetWpm: 450,
      desiredRemainingWallSec: goal,
      predictedRemainingWallSec: fastestSec,
      clamped: goal < fastestSec - 1.5 ? 'fast' : null,
      minSpeed: baseSettings.minSpeed,
      maxSpeed: baseSettings.maxSpeed,
    };
  }

  const slowestSec = evalWpm(80);
  if (goal >= slowestSec - 0.5) {
    return {
      targetWpm: 80,
      desiredRemainingWallSec: goal,
      predictedRemainingWallSec: slowestSec,
      clamped: goal > slowestSec + 1.5 ? 'slow' : null,
      minSpeed: baseSettings.minSpeed,
      maxSpeed: baseSettings.maxSpeed,
    };
  }

  let lo = 80;
  let hi = 450;
  let loSec = slowestSec;
  let hiSec = fastestSec;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const midSec = evalWpm(mid);
    if (midSec > goal) {
      lo = mid;
      loSec = midSec;
    } else {
      hi = mid;
      hiSec = midSec;
    }
  }

  const pickLo = Math.abs(loSec - goal) <= Math.abs(hiSec - goal);

  return {
    targetWpm: pickLo ? lo : hi,
    desiredRemainingWallSec: goal,
    predictedRemainingWallSec: pickLo ? loSec : hiSec,
    clamped: null,
    minSpeed: baseSettings.minSpeed,
    maxSpeed: baseSettings.maxSpeed,
  };
}
