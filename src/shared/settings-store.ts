import {
  ChannelOverride,
  IgnoredChannel,
  sanitizeSettings,
  SETTINGS_SCHEMA_VERSION,
  TodayJrSettings,
} from '../core/types';
import { debug } from './log';

export const SYNC_KEY = 'todayJrSettings';
export const LOCAL_RULES_KEY = 'todayJrChannelRules';
export const MAX_CHANNEL_RULES = 1000;

export interface LocalChannelRules {
  schemaVersion: number;
  channelOverrides: ChannelOverride[];
  ignoredChannels: IgnoredChannel[];
}

export type SyncSettingsPayload = Omit<TodayJrSettings, 'channelOverrides' | 'ignoredChannels'>;

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('QUOTA_BYTES') ||
    msg.includes('MAX_WRITE_OPERATIONS') ||
    msg.includes('QuotaExceededError')
  );
}

/**
 * Enforces an LRU cap on combined channel rules so local storage never grows unbounded.
 */
export function enforceChannelRuleCap(
  overrides: ChannelOverride[],
  ignored: IgnoredChannel[],
  maxRules = MAX_CHANNEL_RULES,
): { channelOverrides: ChannelOverride[]; ignoredChannels: IgnoredChannel[] } {
  const total = overrides.length + ignored.length;
  if (total <= maxRules) {
    return { channelOverrides: overrides, ignoredChannels: ignored };
  }

  type TaggedRule =
    | { kind: 'override'; ts: number; order: number; item: ChannelOverride }
    | { kind: 'ignored'; ts: number; order: number; item: IgnoredChannel };

  const combined: TaggedRule[] = [
    ...overrides.map((item, idx) => ({
      kind: 'override' as const,
      ts: item.updatedAt ?? 0,
      order: idx,
      item,
    })),
    ...ignored.map((item, idx) => ({
      kind: 'ignored' as const,
      ts: item.updatedAt ?? 0,
      order: overrides.length + idx,
      item,
    })),
  ];

  // Keep the most recently updated rules (ties favor later entries)
  combined.sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.order - a.order));
  const kept = combined.slice(0, Math.max(0, maxRules));

  const nextOverrides: ChannelOverride[] = [];
  const nextIgnored: IgnoredChannel[] = [];
  for (const entry of kept) {
    if (entry.kind === 'override') {
      nextOverrides.push(entry.item);
    } else {
      nextIgnored.push(entry.item);
    }
  }

  return {
    channelOverrides: nextOverrides,
    ignoredChannels: nextIgnored,
  };
}

/**
 * Splits full settings into a tiny sync payload (~400B) and a local channel-rules payload.
 */
export function splitForStorage(settings: TodayJrSettings): {
  syncPayload: SyncSettingsPayload;
  localPayload: LocalChannelRules;
} {
  const clean = sanitizeSettings({ ...settings, schemaVersion: SETTINGS_SCHEMA_VERSION });
  const capped = enforceChannelRuleCap(clean.channelOverrides, clean.ignoredChannels);
  const { channelOverrides: _co, ignoredChannels: _ic, ...syncRest } = clean;

  return {
    syncPayload: {
      ...syncRest,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    },
    localPayload: {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      channelOverrides: capped.channelOverrides,
      ignoredChannels: capped.ignoredChannels,
    },
  };
}

/**
 * Loads and merges global settings (`chrome.storage.sync`) and per-channel rules (`chrome.storage.local`).
 * Also transparently reads legacy v1 channel arrays from `sync` if migration hasn't run yet.
 */
export async function loadSettings(): Promise<TodayJrSettings> {
  let syncRaw: Partial<TodayJrSettings> | undefined;
  let localRaw: Partial<LocalChannelRules> | undefined;

  try {
    const syncObj = await chrome.storage.sync.get(SYNC_KEY);
    syncRaw = syncObj[SYNC_KEY] as Partial<TodayJrSettings> | undefined;
  } catch (err) {
    debug('Failed to read sync storage:', err);
  }

  try {
    const localObj = await chrome.storage.local.get(LOCAL_RULES_KEY);
    localRaw = localObj[LOCAL_RULES_KEY] as Partial<LocalChannelRules> | undefined;
  } catch (err) {
    debug('Failed to read local storage:', err);
  }

  const mergedIgnored = [
    ...(Array.isArray(syncRaw?.ignoredChannels) ? syncRaw.ignoredChannels : []),
    ...(Array.isArray(localRaw?.ignoredChannels) ? localRaw.ignoredChannels : []),
  ];
  const mergedOverrides = [
    ...(Array.isArray(syncRaw?.channelOverrides) ? syncRaw.channelOverrides : []),
    ...(Array.isArray(localRaw?.channelOverrides) ? localRaw.channelOverrides : []),
  ];

  return sanitizeSettings({
    ...syncRaw,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    ignoredChannels: mergedIgnored,
    channelOverrides: mergedOverrides,
  });
}

/**
 * Migrates v1 settings (where channel rules lived in `chrome.storage.sync`) to v2 (`chrome.storage.local`).
 * Safe and idempotent to call on every install/update.
 */
export async function migrateIfNeeded(): Promise<void> {
  try {
    const syncObj = await chrome.storage.sync.get(SYNC_KEY);
    const syncRaw = syncObj[SYNC_KEY] as Partial<TodayJrSettings> | undefined;
    if (!syncRaw) {
      const defaults = splitForStorage(sanitizeSettings(null));
      await chrome.storage.sync.set({ [SYNC_KEY]: defaults.syncPayload });
      await chrome.storage.local.set({ [LOCAL_RULES_KEY]: defaults.localPayload });
      return;
    }

    const hasLegacyRulesInSync =
      Array.isArray(syncRaw.ignoredChannels) || Array.isArray(syncRaw.channelOverrides);
    const needsVersionBump =
      typeof syncRaw.schemaVersion !== 'number' || syncRaw.schemaVersion < SETTINGS_SCHEMA_VERSION;

    if (!hasLegacyRulesInSync && !needsVersionBump) {
      return;
    }

    const merged = await loadSettings();
    const { syncPayload, localPayload } = splitForStorage(merged);
    await chrome.storage.local.set({ [LOCAL_RULES_KEY]: localPayload });
    await chrome.storage.sync.set({ [SYNC_KEY]: syncPayload });
    debug('Migrated settings to schema v2');
  } catch (err) {
    debug('Settings migration skipped:', err);
  }
}

export interface SettingsWriter {
  save: (next: TodayJrSettings) => TodayJrSettings;
  flush: () => Promise<void>;
  dispose: () => void;
}

export interface SettingsWriterOptions {
  throttleMs?: number;
  retryDelayMs?: number;
}

/**
 * Creates a throttled, quota-safe storage writer that updates only changed storage areas.
 */
export function createSettingsWriter(options: SettingsWriterOptions = {}): SettingsWriter {
  const throttleMs = options.throttleMs ?? 1000;
  const retryDelayMs = options.retryDelayMs ?? 2000;

  let pending: TodayJrSettings | null = null;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastWriteAt = 0;
  let lastSyncJson: string | null = null;
  let lastLocalJson: string | null = null;
  let inFlight: Promise<void> | null = null;
  let disposed = false;

  async function writeArea(
    area: 'sync' | 'local',
    key: string,
    payload: SyncSettingsPayload | LocalChannelRules,
  ): Promise<boolean> {
    try {
      await chrome.storage[area].set({ [key]: payload });
      return true;
    } catch (err) {
      if (isQuotaError(err)) {
        debug(`Quota/rate error writing ${area}, scheduling retry:`, err);
        return false;
      }
      debug(`Storage error writing ${area}:`, err);
      return true;
    }
  }

  async function performWrite(): Promise<void> {
    if (disposed || !pending) return;
    const snapshot = pending;
    pending = null;

    const { syncPayload, localPayload } = splitForStorage(snapshot);
    const syncJson = JSON.stringify(syncPayload);
    const localJson = JSON.stringify(localPayload);

    let needsRetry = false;
    lastWriteAt = Date.now();

    if (syncJson !== lastSyncJson) {
      const ok = await writeArea('sync', SYNC_KEY, syncPayload);
      if (ok) {
        lastSyncJson = syncJson;
      } else {
        needsRetry = true;
      }
    }

    if (localJson !== lastLocalJson) {
      const ok = await writeArea('local', LOCAL_RULES_KEY, localPayload);
      if (ok) {
        lastLocalJson = localJson;
      } else {
        needsRetry = true;
      }
    }

    if (needsRetry && !disposed) {
      if (!pending) {
        pending = snapshot;
      }
      if (retryTimer === null) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void flush();
        }, retryDelayMs);
      }
    }
  }

  async function flush(): Promise<void> {
    if (disposed) return;
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    if (inFlight) {
      await inFlight;
    }
    if (!pending) return;
    inFlight = performWrite().finally(() => {
      inFlight = null;
    });
    await inFlight;
  }

  function save(next: TodayJrSettings): TodayJrSettings {
    const clean = sanitizeSettings({ ...next, schemaVersion: SETTINGS_SCHEMA_VERSION });
    pending = clean;
    if (disposed) return clean;

    const elapsed = Date.now() - lastWriteAt;
    if (elapsed >= throttleMs && throttleTimer === null && !inFlight) {
      void flush();
    } else if (throttleTimer === null) {
      const waitMs = Math.max(0, throttleMs - elapsed);
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        void flush();
      }, waitMs);
    }
    return clean;
  }

  function dispose(): void {
    disposed = true;
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    pending = null;
  }

  return { save, flush, dispose };
}

/**
 * Subscribes to changes in either `sync` or `local` settings keys and returns an unsubscribe callback.
 */
export function onSettingsChanged(callback: (settings: TodayJrSettings) => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    const relevant =
      (areaName === 'sync' && Boolean(changes[SYNC_KEY])) ||
      (areaName === 'local' && Boolean(changes[LOCAL_RULES_KEY]));
    if (!relevant) return;

    void (async () => {
      const merged = await loadSettings();
      callback(merged);
    })();
  };

  chrome.storage.onChanged.addListener(listener);
  return () => {
    try {
      chrome.storage.onChanged.removeListener(listener);
    } catch {
      // Context invalidated
    }
  };
}
