import { clamp, DailySavingsBucket, LifetimeStats } from '../core/types';
import { getExt } from './browser-api';
import { debug } from './log';

export const STATS_KEY = 'todayJrStats';
export const STATS_SCHEMA_VERSION = 1;
export const MAX_DAILY_BUCKETS = 30;
const MAX_DELTA_SEC = 3600;

export interface StatsDeltaInput {
  deltaSavedSec: number;
  deltaWatchedWallSec: number;
  isNewVideo: boolean;
}

export interface StatsSummary {
  todaySavedSec: number;
  weekSavedSec: number;
  allTimeSavedSec: number;
  totalVideos: number;
}

function roundCenti(value: number): number {
  return Math.round(value * 100) / 100;
}

export function createEmptyLifetimeStats(nowMs = Date.now()): LifetimeStats {
  return {
    schemaVersion: STATS_SCHEMA_VERSION,
    totalSavedSec: 0,
    totalWatchedWallSec: 0,
    totalVideos: 0,
    daily: [],
    updatedAt: nowMs,
  };
}

/**
 * Formats a timestamp as `YYYY-MM-DD` in the user's local calendar timezone.
 */
export function getLocalDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Validates and parses a local `YYYY-MM-DD` date key to local midnight epoch milliseconds.
 */
export function parseLocalDateKey(dateKey: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(y, m - 1, day);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt.getTime();
}

function pruneAndSortBuckets(
  buckets: DailySavingsBucket[],
  cutoffMidnightMs: number | null,
): DailySavingsBucket[] {
  const merged = new Map<string, DailySavingsBucket>();
  for (const b of buckets) {
    if (!b || typeof b.date !== 'string') continue;
    const midnightMs = parseLocalDateKey(b.date);
    if (midnightMs === null) continue;
    if (cutoffMidnightMs !== null && midnightMs < cutoffMidnightMs) continue;

    const saved = typeof b.savedSec === 'number' && Number.isFinite(b.savedSec) ? b.savedSec : 0;
    const watched =
      typeof b.watchedWallSec === 'number' && Number.isFinite(b.watchedWallSec)
        ? Math.max(0, b.watchedWallSec)
        : 0;
    const videos =
      typeof b.videosCount === 'number' && Number.isFinite(b.videosCount)
        ? Math.max(0, Math.round(b.videosCount))
        : 0;

    const prev = merged.get(b.date);
    if (prev) {
      prev.savedSec = roundCenti(prev.savedSec + saved);
      prev.watchedWallSec = roundCenti(prev.watchedWallSec + watched);
      prev.videosCount += videos;
    } else {
      merged.set(b.date, {
        date: b.date,
        savedSec: roundCenti(saved),
        watchedWallSec: roundCenti(watched),
        videosCount: videos,
      });
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_DAILY_BUCKETS);
}

/**
 * Sanitizes stored `LifetimeStats` cleanly against missing fields or corrupted values.
 */
export function sanitizeLifetimeStats(raw: unknown): LifetimeStats {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<LifetimeStats>;
  const totalSavedSec =
    typeof input.totalSavedSec === 'number' && Number.isFinite(input.totalSavedSec)
      ? roundCenti(input.totalSavedSec)
      : 0;
  const totalWatchedWallSec =
    typeof input.totalWatchedWallSec === 'number' && Number.isFinite(input.totalWatchedWallSec)
      ? roundCenti(Math.max(0, input.totalWatchedWallSec))
      : 0;
  const totalVideos =
    typeof input.totalVideos === 'number' && Number.isFinite(input.totalVideos)
      ? Math.max(0, Math.round(input.totalVideos))
      : 0;
  const updatedAt =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
      ? input.updatedAt
      : Date.now();
  const daily = Array.isArray(input.daily) ? pruneAndSortBuckets(input.daily, null) : [];

  return {
    schemaVersion: STATS_SCHEMA_VERSION,
    totalSavedSec,
    totalWatchedWallSec,
    totalVideos,
    daily,
    updatedAt,
  };
}

/**
 * Applies a bounded time-saved delta to `LifetimeStats`, rolling and pruning 30-day daily buckets.
 */
export function applyStatsDelta(
  current: LifetimeStats,
  delta: StatsDeltaInput,
  nowMs = Date.now(),
): LifetimeStats {
  const clean = sanitizeLifetimeStats(current);
  const safeSaved = Number.isFinite(delta.deltaSavedSec)
    ? clamp(delta.deltaSavedSec, -MAX_DELTA_SEC, MAX_DELTA_SEC)
    : 0;
  const safeWatched = Number.isFinite(delta.deltaWatchedWallSec)
    ? clamp(delta.deltaWatchedWallSec, 0, MAX_DELTA_SEC)
    : 0;
  const addVideo = delta.isNewVideo ? 1 : 0;

  const todayKey = getLocalDateKey(nowMs);
  const todayMidnightMs = parseLocalDateKey(todayKey) ?? nowMs;
  const cutoffDate = new Date(todayMidnightMs);
  cutoffDate.setDate(cutoffDate.getDate() - (MAX_DAILY_BUCKETS - 1));

  const nextBuckets = clean.daily.map((b) => ({ ...b }));
  const existing = nextBuckets.find((b) => b.date === todayKey);
  if (existing) {
    existing.savedSec = roundCenti(existing.savedSec + safeSaved);
    existing.watchedWallSec = roundCenti(existing.watchedWallSec + safeWatched);
    existing.videosCount += addVideo;
  } else {
    nextBuckets.push({
      date: todayKey,
      savedSec: roundCenti(safeSaved),
      watchedWallSec: roundCenti(safeWatched),
      videosCount: addVideo,
    });
  }

  return {
    schemaVersion: STATS_SCHEMA_VERSION,
    totalSavedSec: roundCenti(clean.totalSavedSec + safeSaved),
    totalWatchedWallSec: roundCenti(clean.totalWatchedWallSec + safeWatched),
    totalVideos: clean.totalVideos + addVideo,
    daily: pruneAndSortBuckets(nextBuckets, cutoffDate.getTime()),
    updatedAt: nowMs,
  };
}

/**
 * Computes Today, trailing 7-day, and All-Time totals including any active-tab unflushed delta.
 */
export function summarizeStats(
  stats: LifetimeStats,
  liveExtraSavedSec = 0,
  nowMs = Date.now(),
): StatsSummary {
  const clean = sanitizeLifetimeStats(stats);
  const todayKey = getLocalDateKey(nowMs);
  const todayMidnightMs = parseLocalDateKey(todayKey) ?? nowMs;
  const weekStartDate = new Date(todayMidnightMs);
  weekStartDate.setDate(weekStartDate.getDate() - 6);
  const weekStartMs = weekStartDate.getTime();

  let todaySaved = 0;
  let weekSaved = 0;

  for (const b of clean.daily) {
    const bMs = parseLocalDateKey(b.date);
    if (bMs === null) continue;
    if (b.date === todayKey) {
      todaySaved += b.savedSec;
    }
    if (bMs >= weekStartMs && bMs <= todayMidnightMs) {
      weekSaved += b.savedSec;
    }
  }

  const liveExtra = Number.isFinite(liveExtraSavedSec)
    ? clamp(liveExtraSavedSec, -MAX_DELTA_SEC, MAX_DELTA_SEC)
    : 0;

  return {
    todaySavedSec: roundCenti(todaySaved + liveExtra),
    weekSavedSec: roundCenti(weekSaved + liveExtra),
    allTimeSavedSec: roundCenti(clean.totalSavedSec + liveExtra),
    totalVideos: clean.totalVideos,
  };
}

/**
 * Loads lifetime and daily time-saved statistics from device-local storage.
 */
export async function loadLifetimeStats(): Promise<LifetimeStats> {
  try {
    const obj = await getExt().storage.local.get(STATS_KEY);
    const raw = obj[STATS_KEY];
    return raw ? sanitizeLifetimeStats(raw) : createEmptyLifetimeStats();
  } catch (err) {
    debug('Failed to load lifetime stats:', err);
    return createEmptyLifetimeStats();
  }
}

/**
 * Atomically reads, updates, and persists a time-saved delta in `storage.local`.
 */
export async function recordLifetimeStatsDelta(
  delta: StatsDeltaInput,
  nowMs = Date.now(),
): Promise<LifetimeStats> {
  const current = await loadLifetimeStats();
  const next = applyStatsDelta(current, delta, nowMs);
  try {
    await getExt().storage.local.set({ [STATS_KEY]: next });
  } catch (err) {
    debug('Failed to save lifetime stats:', err);
  }
  return next;
}

/**
 * Resets all stored time-saved counters to zero cleanly.
 */
export async function resetLifetimeStats(nowMs = Date.now()): Promise<LifetimeStats> {
  const empty = createEmptyLifetimeStats(nowMs);
  try {
    await getExt().storage.local.set({ [STATS_KEY]: empty });
  } catch (err) {
    debug('Failed to reset lifetime stats:', err);
  }
  return empty;
}

/**
 * Subscribes to `storage.local` updates for `todayJrStats` with out-of-order protection.
 */
export function onStatsChanged(callback: (stats: LifetimeStats) => void): () => void {
  let active = true;
  let seq = 0;

  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (!active || areaName !== 'local' || !changes[STATS_KEY]) return;

    const mySeq = ++seq;
    void (async () => {
      const next = await loadLifetimeStats();
      if (!active || mySeq !== seq) return;
      callback(next);
    })();
  };

  const storage = getExt().storage;
  storage.onChanged.addListener(listener);
  return () => {
    active = false;
    try {
      storage.onChanged.removeListener(listener);
    } catch {
      // Context invalidated
    }
  };
}
