import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyStatsDelta,
  createEmptyLifetimeStats,
  getLocalDateKey,
  loadLifetimeStats,
  MAX_DAILY_BUCKETS,
  onStatsChanged,
  recordLifetimeStatsDelta,
  resetLifetimeStats,
  STATS_KEY,
  summarizeStats,
} from '../src/shared/stats-store';

interface MockLocalArea {
  data: Record<string, unknown>;
  get: (key: string) => Promise<Record<string, unknown>>;
  set: (obj: Record<string, unknown>) => Promise<void>;
}

type ChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void;

let localArea: MockLocalArea;
let listeners: Set<ChangeListener>;

function emitLocalChange(key: string): void {
  const changes: Record<string, chrome.storage.StorageChange> = {
    [key]: { newValue: localArea.data[key] },
  };
  for (const listener of listeners) {
    listener(changes, 'local');
  }
}

beforeEach(() => {
  localArea = {
    data: {},
    async get(key: string) {
      return key in this.data ? { [key]: structuredClone(this.data[key]) } : {};
    },
    async set(obj: Record<string, unknown>) {
      for (const [k, v] of Object.entries(obj)) {
        this.data[k] = structuredClone(v);
      }
    },
  };
  listeners = new Set();
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: localArea,
      onChanged: {
        addListener: vi.fn((fn: ChangeListener) => {
          listeners.add(fn);
        }),
        removeListener: vi.fn((fn: ChangeListener) => {
          listeners.delete(fn);
        }),
      },
    },
  };
});

describe('stats-store', () => {
  it('accumulates daily buckets cleanly across dates and prunes entries older than 30 days', () => {
    const day1 = new Date(2026, 0, 1, 14, 0, 0).getTime();
    let stats = createEmptyLifetimeStats(day1);

    stats = applyStatsDelta(
      stats,
      { deltaSavedSec: 45, deltaWatchedWallSec: 90, isNewVideo: true },
      day1,
    );
    stats = applyStatsDelta(
      stats,
      { deltaSavedSec: 15, deltaWatchedWallSec: 30, isNewVideo: false },
      day1,
    );

    expect(stats.totalSavedSec).toBe(60);
    expect(stats.totalWatchedWallSec).toBe(120);
    expect(stats.totalVideos).toBe(1);
    expect(stats.daily).toEqual([
      { date: getLocalDateKey(day1), savedSec: 60, watchedWallSec: 120, videosCount: 1 },
    ]);

    // Add 35 consecutive later days -> total buckets must stay capped at MAX_DAILY_BUCKETS (30)
    for (let offset = 1; offset <= 35; offset += 1) {
      const ts = new Date(2026, 0, 1 + offset, 12, 0, 0).getTime();
      stats = applyStatsDelta(
        stats,
        { deltaSavedSec: 10, deltaWatchedWallSec: 20, isNewVideo: offset % 2 === 0 },
        ts,
      );
    }

    expect(stats.daily).toHaveLength(MAX_DAILY_BUCKETS);
    expect(stats.daily[0]?.date).toBe(getLocalDateKey(new Date(2026, 0, 7, 12, 0, 0).getTime()));
    expect(stats.totalSavedSec).toBe(60 + 350);
  });

  it('clamps extreme clock-jump deltas and computes Today / 7 Days / All-Time accurately', () => {
    const base = new Date(2026, 4, 15, 10, 0, 0).getTime();
    const tenDaysAgo = new Date(2026, 4, 5, 10, 0, 0).getTime();
    const threeDaysAgo = new Date(2026, 4, 12, 10, 0, 0).getTime();

    let stats = createEmptyLifetimeStats(tenDaysAgo);
    stats = applyStatsDelta(
      stats,
      { deltaSavedSec: 200, deltaWatchedWallSec: 400, isNewVideo: true },
      tenDaysAgo,
    );
    stats = applyStatsDelta(
      stats,
      { deltaSavedSec: 120, deltaWatchedWallSec: 240, isNewVideo: true },
      threeDaysAgo,
    );
    // Sleep-jump aberration (> 3600s) is clamped cleanly to 3600s
    stats = applyStatsDelta(
      stats,
      { deltaSavedSec: 99999, deltaWatchedWallSec: 99999, isNewVideo: false },
      base,
    );

    const summary = summarizeStats(stats, 15, base);
    expect(summary.todaySavedSec).toBe(3615);
    expect(summary.weekSavedSec).toBe(3600 + 120 + 15);
    expect(summary.allTimeSavedSec).toBe(3600 + 120 + 200 + 15);
    expect(summary.totalVideos).toBe(2);
  });

  it('persists records, resets cleanly, and guards onStatsChanged ordering/unsubscribe', async () => {
    const empty = await loadLifetimeStats();
    expect(empty.totalSavedSec).toBe(0);

    await recordLifetimeStatsDelta({
      deltaSavedSec: 35,
      deltaWatchedWallSec: 70,
      isNewVideo: true,
    });
    const loaded = await loadLifetimeStats();
    expect(loaded.totalSavedSec).toBe(35);
    expect(loaded.totalVideos).toBe(1);

    // Out-of-order storage read protection
    const resolvers: Array<() => void> = [];
    let callIdx = 0;
    const origGet = localArea.get.bind(localArea);
    localArea.get = async (key: string) => {
      const idx = ++callIdx;
      await new Promise<void>((r) => resolvers.push(r));
      await origGet(key);
      if (idx === 1) {
        return { [key]: { ...loaded, totalSavedSec: 11 } };
      }
      return { [key]: { ...loaded, totalSavedSec: 99 } };
    };

    const seen: number[] = [];
    const unsub = onStatsChanged((s) => seen.push(s.totalSavedSec));
    emitLocalChange(STATS_KEY);
    emitLocalChange(STATS_KEY);

    resolvers[1]();
    await Promise.resolve();
    await Promise.resolve();
    resolvers[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([99]);

    unsub();
    emitLocalChange(STATS_KEY);
    resolvers[2]?.();
    await Promise.resolve();
    expect(seen).toEqual([99]);

    localArea.get = origGet;
    const wiped = await resetLifetimeStats();
    expect(wiped.totalSavedSec).toBe(0);
    expect((await loadLifetimeStats()).totalVideos).toBe(0);
  });
});
