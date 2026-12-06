import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION, TodayJrSettings } from '../src/core/types';
import {
  createSettingsWriter,
  enforceChannelRuleCap,
  loadSettings,
  LOCAL_RULES_KEY,
  migrateIfNeeded,
  onSettingsChanged,
  splitForStorage,
  SYNC_KEY,
} from '../src/shared/settings-store';

interface MockStorageArea {
  data: Record<string, unknown>;
  setCalls: number;
  failNextWith?: Error;
  get: (key: string) => Promise<Record<string, unknown>>;
  set: (obj: Record<string, unknown>) => Promise<void>;
}

type ChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void;

function makeMockArea(initial: Record<string, unknown> = {}): MockStorageArea {
  return {
    data: { ...initial },
    setCalls: 0,
    async get(key: string) {
      return key in this.data ? { [key]: structuredClone(this.data[key]) } : {};
    },
    async set(obj: Record<string, unknown>) {
      this.setCalls += 1;
      if (this.failNextWith) {
        const err = this.failNextWith;
        this.failNextWith = undefined;
        throw err;
      }
      for (const [k, v] of Object.entries(obj)) {
        this.data[k] = structuredClone(v);
      }
    },
  };
}

let syncArea: MockStorageArea;
let localArea: MockStorageArea;
let listeners: Set<ChangeListener>;

function emitStorageChange(areaName: 'sync' | 'local', key: string): void {
  const changes: Record<string, chrome.storage.StorageChange> = {
    [key]: { newValue: areaName === 'sync' ? syncArea.data[key] : localArea.data[key] },
  };
  for (const listener of listeners) {
    listener(changes, areaName);
  }
}

beforeEach(() => {
  syncArea = makeMockArea();
  localArea = makeMockArea();
  listeners = new Set();
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      sync: syncArea,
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

describe('settings-store', () => {
  it('migrates v1 sync channel rules to local storage cleanly', async () => {
    syncArea.data[SYNC_KEY] = {
      enabled: true,
      targetWpm: 210,
      minSpeed: 0.5,
      maxSpeed: 2.5,
      silenceMode: 'boost',
      silenceBoostSpeed: 2.4,
      autoSkipMusic: true,
      showToolbarBadge: true,
      fallbackSpeed: 1.0,
      ignoredChannels: [{ id: 'UC_off', name: 'Off Channel' }],
      channelOverrides: [
        {
          id: 'UC_custom',
          name: 'Custom Channel',
          targetWpm: 235,
          minSpeed: 0.5,
          maxSpeed: 2.5,
          silenceMode: 'natural',
          silenceBoostSpeed: 2.2,
          autoSkipMusic: true,
        },
      ],
    };

    await migrateIfNeeded();

    const syncStored = syncArea.data[SYNC_KEY] as Record<string, unknown>;
    expect(syncStored.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(syncStored.targetWpm).toBe(210);
    expect('ignoredChannels' in syncStored).toBe(false);
    expect('channelOverrides' in syncStored).toBe(false);

    const localStored = localArea.data[LOCAL_RULES_KEY] as {
      schemaVersion: number;
      ignoredChannels: Array<{ id: string }>;
      channelOverrides: Array<{ id: string; targetWpm: number }>;
    };
    expect(localStored.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(localStored.ignoredChannels).toHaveLength(1);
    expect(localStored.channelOverrides[0]).toMatchObject({ id: 'UC_custom', targetWpm: 235 });

    const loaded = await loadSettings();
    expect(loaded.targetWpm).toBe(210);
    expect(loaded.ignoredChannels[0]?.id).toBe('UC_off');
    expect(loaded.channelOverrides[0]?.id).toBe('UC_custom');
  });

  it('does not clobber un-synced profiles when sync storage is empty during migrateIfNeeded', async () => {
    localArea.data[LOCAL_RULES_KEY] = {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      ignoredChannels: [{ id: 'UC_keep', name: 'Keep Me', updatedAt: 100 }],
      channelOverrides: [],
    };

    await migrateIfNeeded();

    expect(syncArea.setCalls).toBe(0);
    expect(localArea.setCalls).toBe(0);
    const loaded = await loadSettings();
    expect(loaded.ignoredChannels[0]?.id).toBe('UC_keep');
  });

  it('splits sync and local payloads and skips writing unchanged areas', async () => {
    const writer = createSettingsWriter({ throttleMs: 1000 });
    const s1: TodayJrSettings = {
      ...DEFAULT_SETTINGS,
      targetWpm: 205,
    };
    writer.save(s1);
    await writer.flush();
    expect(syncArea.setCalls).toBe(1);
    expect(localArea.setCalls).toBe(1);

    // Changing only a global setting should write sync only, not local
    writer.save({ ...s1, targetWpm: 220 });
    await writer.flush();
    expect(syncArea.setCalls).toBe(2);
    expect(localArea.setCalls).toBe(1);
    writer.dispose();
  });

  it('persists cross-UI toggle cycles when syncObserved keeps writer cache current', async () => {
    const writer = createSettingsWriter({ throttleMs: 1000 });

    writer.save({ ...DEFAULT_SETTINGS, enabled: false });
    await writer.flush();
    expect(syncArea.setCalls).toBe(1);
    expect((await loadSettings()).enabled).toBe(false);

    // Another UI (e.g. popup) writes enabled: true; this context receives and syncs it
    const externalTrue: TodayJrSettings = { ...DEFAULT_SETTINGS, enabled: true };
    const { syncPayload } = splitForStorage(externalTrue);
    await syncArea.set({ [SYNC_KEY]: syncPayload });
    writer.syncObserved(externalTrue);

    // Turning enabled: false again MUST still write to storage instead of hitting stale cache
    writer.save({ ...DEFAULT_SETTINGS, enabled: false });
    await writer.flush();
    expect(syncArea.setCalls).toBe(3);
    expect((await loadSettings()).enabled).toBe(false);
    writer.dispose();
  });

  it('reports pending and last-written state accurately to suppress self-echoes', async () => {
    vi.useFakeTimers();
    try {
      const writer = createSettingsWriter({ throttleMs: 1000 });
      const s1 = writer.save({ ...DEFAULT_SETTINGS, targetWpm: 195 });
      await vi.advanceTimersByTimeAsync(10);

      // Leading write completed; now queue trailing write
      const s2 = writer.save({ ...DEFAULT_SETTINGS, targetWpm: 250 });
      expect(writer.hasPending()).toBe(true);
      expect(writer.matchesLastWritten(s1)).toBe(true);
      expect(writer.matchesLastWritten(s2)).toBe(false);

      await vi.advanceTimersByTimeAsync(1000);
      expect(writer.hasPending()).toBe(false);
      expect(writer.matchesLastWritten(s2)).toBe(true);
      expect(writer.matchesLastWritten({ ...s2, targetWpm: 260 })).toBe(false);
      writer.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores out-of-order storage reads and stops callbacks after unsubscribe', async () => {
    const resolvers: Array<() => void> = [];
    let callIdx = 0;
    syncArea.get = async (key: string) => {
      const current = ++callIdx;
      const snapshot = current === 1 ? { targetWpm: 210 } : { targetWpm: 260 };
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      return { [key]: { ...DEFAULT_SETTINGS, ...snapshot } };
    };

    const observed: number[] = [];
    const unsubscribe = onSettingsChanged((merged) => {
      observed.push(merged.targetWpm);
    });

    emitStorageChange('sync', SYNC_KEY);
    emitStorageChange('sync', SYNC_KEY);

    // Second change finishes first (260), then stale first read resolves (210)
    resolvers[1]();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    resolvers[0]();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(observed).toEqual([260]);

    unsubscribe();
    emitStorageChange('sync', SYNC_KEY);
    resolvers[2]?.();
    await Promise.resolve();
    expect(observed).toEqual([260]);
  });

  it('throttles rapid slider saves and persists the final value', async () => {
    vi.useFakeTimers();
    try {
      const writer = createSettingsWriter({ throttleMs: 1000 });
      for (let i = 0; i < 100; i += 1) {
        writer.save({ ...DEFAULT_SETTINGS, targetWpm: 150 + i });
      }
      // At most 1 immediate leading write while throttled
      await vi.advanceTimersByTimeAsync(100);
      expect(syncArea.setCalls).toBeLessThanOrEqual(1);

      // Trailing write fires after throttleMs with the final value (150 + 99 = 249)
      await vi.advanceTimersByTimeAsync(1000);
      expect(syncArea.setCalls).toBeLessThanOrEqual(2);
      const loaded = await loadSettings();
      expect(loaded.targetWpm).toBe(249);
      writer.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries once after quota/rate error', async () => {
    vi.useFakeTimers();
    try {
      const writer = createSettingsWriter({ throttleMs: 1000, retryDelayMs: 500 });
      syncArea.failNextWith = new Error('MAX_WRITE_OPERATIONS_PER_MINUTE quota exceeded');

      writer.save({ ...DEFAULT_SETTINGS, targetWpm: 230 });
      await vi.advanceTimersByTimeAsync(50);
      expect((await loadSettings()).targetWpm).not.toBe(230);

      await vi.advanceTimersByTimeAsync(600);
      expect((await loadSettings()).targetWpm).toBe(230);
      writer.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry permanently or poison cache on QUOTA_BYTES_PER_ITEM errors', async () => {
    vi.useFakeTimers();
    try {
      const writer = createSettingsWriter({ throttleMs: 1000, retryDelayMs: 200, maxRetries: 2 });
      writer.save({ ...DEFAULT_SETTINGS, targetWpm: 200 });
      await writer.flush();
      expect(syncArea.setCalls).toBe(1);

      syncArea.failNextWith = new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      writer.save({ ...DEFAULT_SETTINGS, targetWpm: 240 });
      await writer.flush();
      expect(syncArea.setCalls).toBe(2);

      // Permanent item-size error must not trigger timer retry loops
      await vi.advanceTimersByTimeAsync(2000);
      expect(syncArea.setCalls).toBe(2);

      // Cache must not be poisoned, so a subsequent save of 240 still attempts storage write
      writer.save({ ...DEFAULT_SETTINGS, targetWpm: 240 });
      await writer.flush();
      expect(syncArea.setCalls).toBe(3);
      expect((await loadSettings()).targetWpm).toBe(240);
      writer.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces LRU cap on combined channel rules', () => {
    const overrides = Array.from({ length: 6 }, (_, i) => ({
      id: `UC_c${i}`,
      name: `C${i}`,
      updatedAt: 100 + i,
      targetWpm: 200,
      minSpeed: 0.5,
      maxSpeed: 2.5,
      silenceMode: 'natural' as const,
      silenceBoostSpeed: 2.2,
      autoSkipMusic: true,
    }));
    const ignored = Array.from({ length: 6 }, (_, i) => ({
      id: `UC_i${i}`,
      name: `I${i}`,
      updatedAt: 200 + i,
    }));

    const capped = enforceChannelRuleCap(overrides, ignored, 8);
    expect(capped.channelOverrides.length + capped.ignoredChannels.length).toBe(8);
    // All 6 newer ignored entries (ts 200..205) and top 2 overrides (ts 104, 105) kept
    expect(capped.ignoredChannels).toHaveLength(6);
    expect(capped.channelOverrides.map((c) => c.id).sort()).toEqual(['UC_c4', 'UC_c5']);

    const split = splitForStorage({
      ...DEFAULT_SETTINGS,
      channelOverrides: overrides,
      ignoredChannels: ignored,
    });
    expect(split.localPayload.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
  });
});
