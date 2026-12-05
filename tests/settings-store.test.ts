import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION, TodayJrSettings } from '../src/core/types';
import {
  createSettingsWriter,
  enforceChannelRuleCap,
  loadSettings,
  LOCAL_RULES_KEY,
  migrateIfNeeded,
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

beforeEach(() => {
  syncArea = makeMockArea();
  localArea = makeMockArea();
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      sync: syncArea,
      local: localArea,
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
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
