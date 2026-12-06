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

type WriteResult = 'ok' | 'retry' | 'error';

function isPermanentQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.includes('QUOTA_BYTES_PER_ITEM');
}

function isTransientQuotaError(err: unknown): boolean {
  if (isPermanentQuotaError(err)) return false;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('MAX_WRITE_OPERATIONS') ||
    msg.includes('QUOTA_BYTES') ||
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
 * Safe and idempotent to call on every install/update without clobbering un-synced profiles.
 */
export async function migrateIfNeeded(): Promise<void> {
  try {
    const syncObj = await chrome.storage.sync.get(SYNC_KEY);
    const syncRaw = syncObj[SYNC_KEY] as Partial<TodayJrSettings> | undefined;
    if (!syncRaw) {
      // Do not write defaults when sync is empty, avoiding clobbering initial cross-device pull
      return;
    }

    const hasLegacyRulesInSync =
      Array.isArray(syncRaw.ignoredChannels) || Array.isArray(syncRaw.channelOverrides);
    const needsVersionBump =
      typeof syncRaw.schemaVersion !== 'number' || syncRaw.schemaVersion < SETTINGS_SCHEMA_VERSION;

    if (!hasLegacyRulesInSync && !needsVersionBump) {
      return;
    }

    const localObj = await chrome.storage.local.get(LOCAL_RULES_KEY);
    const localRaw = localObj[LOCAL_RULES_KEY] as Partial<LocalChannelRules> | undefined;

    const merged = sanitizeSettings({
      ...syncRaw,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      ignoredChannels: [
        ...(Array.isArray(syncRaw.ignoredChannels) ? syncRaw.ignoredChannels : []),
        ...(Array.isArray(localRaw?.ignoredChannels) ? localRaw.ignoredChannels : []),
      ],
      channelOverrides: [
        ...(Array.isArray(syncRaw.channelOverrides) ? syncRaw.channelOverrides : []),
        ...(Array.isArray(localRaw?.channelOverrides) ? localRaw.channelOverrides : []),
      ],
    });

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
  syncObserved: (observed: TodayJrSettings) => void;
  hasPending: () => boolean;
  matchesLastWritten: (observed: TodayJrSettings) => boolean;
  dispose: () => void;
}

export interface SettingsWriterOptions {
  throttleMs?: number;
  retryDelayMs?: number;
  maxRetries?: number;
}

/**
 * Creates a throttled, quota-safe storage writer that updates only changed storage areas.
 */
export function createSettingsWriter(options: SettingsWriterOptions = {}): SettingsWriter {
  const throttleMs = options.throttleMs ?? 1000;
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const maxRetries = options.maxRetries ?? 5;

  let pending: TodayJrSettings | null = null;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastWriteAt = 0;
  let retryCount = 0;
  let lastSyncJson: string | null = null;
  let lastLocalJson: string | null = null;
  let inFlight: Promise<void> | null = null;
  let disposed = false;

  async function writeArea(
    area: 'sync' | 'local',
    key: string,
    payload: SyncSettingsPayload | LocalChannelRules,
  ): Promise<WriteResult> {
    try {
      await chrome.storage[area].set({ [key]: payload });
      return 'ok';
    } catch (err) {
      if (isTransientQuotaError(err)) {
        debug(`Quota/rate error writing ${area}, scheduling retry:`, err);
        return 'retry';
      }
      debug(`Storage error writing ${area}:`, err);
      return 'error';
    }
  }

  async function performWrite(): Promise<void> {
    if (disposed || !pending) return;
    const snapshot = pending;
    pending = null;

    const { syncPayload, localPayload } = splitForStorage(snapshot);
    const syncJson = JSON.stringify(syncPayload);
    const localJson = JSON.stringify(localPayload);

    lastWriteAt = Date.now();

    const writeSync = syncJson !== lastSyncJson;
    const writeLocal = localJson !== lastLocalJson;

    const [syncStatus, localStatus] = await Promise.all([
      writeSync ? writeArea('sync', SYNC_KEY, syncPayload) : Promise.resolve<WriteResult>('ok'),
      writeLocal
        ? writeArea('local', LOCAL_RULES_KEY, localPayload)
        : Promise.resolve<WriteResult>('ok'),
    ]);

    if (writeSync && syncStatus === 'ok') {
      lastSyncJson = syncJson;
    }
    if (writeLocal && localStatus === 'ok') {
      lastLocalJson = localJson;
    }

    const needsRetry = syncStatus === 'retry' || localStatus === 'retry';
    if (needsRetry && !disposed && retryCount < maxRetries) {
      retryCount += 1;
      if (!pending) {
        pending = snapshot;
      }
      if (retryTimer === null) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void flush();
        }, retryDelayMs);
      }
    } else {
      retryCount = 0;
    }
  }

  function startWrite(): Promise<void> {
    const run = (async () => {
      try {
        await performWrite();
      } finally {
        inFlight = null;
      }
    })();
    inFlight = run;
    return run;
  }

  async function flush(): Promise<void> {
    if (disposed) return;
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }

    while (!disposed) {
      if (inFlight) {
        await inFlight;
        continue;
      }
      if (!pending || retryTimer !== null || throttleTimer !== null) {
        break;
      }
      await startWrite();
    }
  }

  function syncObserved(observed: TodayJrSettings): void {
    const { syncPayload, localPayload } = splitForStorage(observed);
    lastSyncJson = JSON.stringify(syncPayload);
    lastLocalJson = JSON.stringify(localPayload);
  }

  function hasPending(): boolean {
    return pending !== null || inFlight !== null || throttleTimer !== null || retryTimer !== null;
  }

  function matchesLastWritten(observed: TodayJrSettings): boolean {
    const { syncPayload, localPayload } = splitForStorage(observed);
    return (
      JSON.stringify(syncPayload) === lastSyncJson && JSON.stringify(localPayload) === lastLocalJson
    );
  }

  function save(next: TodayJrSettings): TodayJrSettings {
    const clean = sanitizeSettings({ ...next, schemaVersion: SETTINGS_SCHEMA_VERSION });
    pending = clean;
    if (disposed) return clean;

    const elapsed = Date.now() - lastWriteAt;
    if (elapsed >= throttleMs && throttleTimer === null && !inFlight && retryTimer === null) {
      void startWrite();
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

  return { save, flush, syncObserved, hasPending, matchesLastWritten, dispose };
}

/**
 * Subscribes to changes in either `sync` or `local` settings keys and returns an unsubscribe callback.
 */
export function onSettingsChanged(callback: (settings: TodayJrSettings) => void): () => void {
  let active = true;
  let seq = 0;

  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (!active) return;
    const relevant =
      (areaName === 'sync' && Boolean(changes[SYNC_KEY])) ||
      (areaName === 'local' && Boolean(changes[LOCAL_RULES_KEY]));
    if (!relevant) return;

    const mySeq = ++seq;
    void (async () => {
      const merged = await loadSettings();
      if (!active || mySeq !== seq) return;
      callback(merged);
    })();
  };

  chrome.storage.onChanged.addListener(listener);
  return () => {
    active = false;
    try {
      chrome.storage.onChanged.removeListener(listener);
    } catch {
      // Context invalidated
    }
  };
}
