import { enforceChannelRuleCap } from './channel-settings';
import { sanitizeSettings, SETTINGS_SCHEMA_VERSION, TodayJrSettings } from './types';

export const MAX_BACKUP_BYTES = 1_048_576;

export interface SettingsBackupEnvelope {
  app: 'today-jr';
  formatVersion: 1;
  exportedAt: string;
  extensionVersion: string;
  settings: TodayJrSettings;
  enabledSiteOrigins: string[];
}

export interface SettingsBackupImportSummary {
  customRules: number;
  pausedRules: number;
  categoryRules: number;
  enabledSites: number;
}

export type SettingsBackupImportResult =
  | {
      ok: true;
      settings: TodayJrSettings;
      enabledSiteOrigins: string[];
      summary: SettingsBackupImportSummary;
    }
  | {
      ok: false;
      error: string;
    };

const ORIGIN_PATTERN_RE = /^https?:\/\/[^/\s]+\/\*$/i;
const BUILTIN_YOUTUBE_PATTERNS = new Set([
  'https://www.youtube.com/*',
  'https://www.youtube-nocookie.com/*',
]);

const RECOGNIZED_SETTINGS_KEYS = [
  'enabled',
  'targetWpm',
  'minSpeed',
  'maxSpeed',
  'silenceMode',
  'silenceBoostSpeed',
  'autoSkipMusic',
  'showToolbarBadge',
  'showPlayerTimeLeft',
  'showGenericFloatingBadge',
  'fallbackSpeed',
  'responsiveness',
  'rewindOnResume',
  'recapBackSec',
  'recapSpeed',
  'discountFillers',
  'easeTechnicalDensity',
  'categoryRules',
  'ignoredChannels',
  'channelOverrides',
  'schemaVersion',
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeOriginList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || !ORIGIN_PATTERN_RE.test(trimmed)) continue;
    try {
      const parsed = new URL(trimmed.slice(0, -1));
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const canonical = `${parsed.origin}/*`;
      if (BUILTIN_YOUTUBE_PATTERNS.has(canonical)) continue;
      seen.add(canonical);
    } catch {
      // Ignore malformed origin patterns
    }
  }
  return Array.from(seen);
}

function finalizeImportedSettings(candidate: Partial<TodayJrSettings>): TodayJrSettings {
  const clean = sanitizeSettings({ ...candidate, schemaVersion: SETTINGS_SCHEMA_VERSION });
  const capped = enforceChannelRuleCap(clean.channelOverrides, clean.ignoredChannels);
  return {
    ...clean,
    channelOverrides: capped.channelOverrides,
    ignoredChannels: capped.ignoredChannels,
  };
}

/**
 * Builds a clean, portable JSON backup envelope containing all settings and granted site patterns.
 */
export function createSettingsBackup(
  settings: TodayJrSettings,
  enabledSiteOrigins: readonly string[],
  extensionVersion: string,
  exportedAt = new Date().toISOString(),
): SettingsBackupEnvelope {
  const normalizedSettings = finalizeImportedSettings(settings);
  return {
    app: 'today-jr',
    formatVersion: 1,
    exportedAt,
    extensionVersion: extensionVersion || '1.2.0',
    settings: normalizedSettings,
    enabledSiteOrigins: normalizeOriginList(enabledSiteOrigins),
  };
}

/**
 * Parses and sanitizes an imported settings backup JSON string (supporting both full envelopes
 * and raw `TodayJrSettings` payloads while rejecting malformed or oversized inputs).
 */
export function parseSettingsBackup(rawText: string): SettingsBackupImportResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, error: 'The selected backup file is empty.' };
  }

  const byteLen =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(rawText).byteLength
      : rawText.length;
  if (byteLen > MAX_BACKUP_BYTES) {
    return { ok: false, error: 'Backup file exceeds the 1 MB maximum size.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Could not parse JSON from this file.' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup JSON must contain a settings object.' };
  }

  if ('app' in parsed && parsed.app !== 'today-jr') {
    return { ok: false, error: 'This file is not a Today Jr! settings backup.' };
  }

  let candidateObj: Record<string, unknown>;
  if ('settings' in parsed) {
    if (!isPlainObject(parsed.settings)) {
      return { ok: false, error: 'Invalid settings object inside backup file.' };
    }
    candidateObj = parsed.settings;
  } else {
    candidateObj = parsed;
  }

  const hasRecognizedKey = RECOGNIZED_SETTINGS_KEYS.some((key) => key in candidateObj);
  if (!hasRecognizedKey) {
    return { ok: false, error: 'No recognizable Today Jr! settings were found in this file.' };
  }

  const settings = finalizeImportedSettings(candidateObj as Partial<TodayJrSettings>);
  const enabledSiteOrigins = normalizeOriginList(parsed.enabledSiteOrigins);

  return {
    ok: true,
    settings,
    enabledSiteOrigins,
    summary: {
      customRules: settings.channelOverrides.length,
      pausedRules: settings.ignoredChannels.length,
      categoryRules: settings.categoryRules.length,
      enabledSites: enabledSiteOrigins.length,
    },
  };
}
