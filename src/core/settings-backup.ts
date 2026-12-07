import { enforceChannelRuleCap } from './channel-settings';
import { filterGenericOriginPatterns } from './origin-patterns';
import {
  DEFAULT_SETTINGS,
  sanitizeSettings,
  SETTINGS_SCHEMA_VERSION,
  TodayJrSettings,
} from './types';

declare const __APP_VERSION__: string | undefined;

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

const RECOGNIZED_SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as Array<keyof TodayJrSettings>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeOriginList(raw: unknown): string[] {
  return Array.isArray(raw) ? filterGenericOriginPatterns(raw as string[]) : [];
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
  const fallbackVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
  return {
    app: 'today-jr',
    formatVersion: 1,
    exportedAt,
    extensionVersion: extensionVersion || fallbackVersion,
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

  const hasRecognizedKey = RECOGNIZED_SETTINGS_KEYS.some((key) =>
    Object.prototype.hasOwnProperty.call(candidateObj, key),
  );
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
