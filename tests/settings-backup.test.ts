import { describe, expect, it } from 'vitest';
import {
  createSettingsBackup,
  MAX_BACKUP_BYTES,
  parseSettingsBackup,
} from '../src/core/settings-backup';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION, TodayJrSettings } from '../src/core/types';

describe('settings-backup JSON export and import validation', () => {
  it('round-trips global settings, custom/paused rules, and non-YouTube enabled site origins', () => {
    const customSettings: TodayJrSettings = {
      ...DEFAULT_SETTINGS,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      targetWpm: 225,
      fallbackSpeed: 1.35,
      responsiveness: 'snappy',
      rewindOnResume: true,
      recapBackSec: 7,
      recapSpeed: 0.85,
      discountFillers: true,
      easeTechnicalDensity: true,
      categoryRules: [
        { category: 'Comedy', mode: 'off' },
        { category: 'Education', mode: 'custom', targetWpm: 215 },
      ],
      channelOverrides: [
        {
          id: 'UC_PROF',
          name: 'Professor X',
          targetWpm: 210,
          minSpeed: 0.75,
          maxSpeed: 2.5,
          silenceMode: 'boost',
          silenceBoostSpeed: 2.4,
          autoSkipMusic: true,
          updatedAt: 1700000000000,
        },
      ],
      ignoredChannels: [{ id: 'UC_MUSIC', name: 'Music Channel', updatedAt: 1700000000100 }],
    };

    const backup = createSettingsBackup(
      customSettings,
      [
        'https://coursera.org/*',
        'https://www.youtube.com/*',
        'https://www.youtube-nocookie.com/*',
        'https://coursera.org/*',
        'https://vimeo.com/*',
      ],
      '1.2.0',
      '2026-12-07T02:00:00.000Z',
    );

    expect(backup.app).toBe('today-jr');
    expect(backup.formatVersion).toBe(1);
    expect(backup.enabledSiteOrigins).toEqual(['https://coursera.org/*', 'https://vimeo.com/*']);

    const imported = parseSettingsBackup(JSON.stringify(backup));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.settings).toEqual(customSettings);
    expect(imported.enabledSiteOrigins).toEqual(['https://coursera.org/*', 'https://vimeo.com/*']);
    expect(imported.summary).toEqual({
      customRules: 1,
      pausedRules: 1,
      categoryRules: 2,
      enabledSites: 2,
    });
  });

  it('accepts raw TodayJrSettings payloads and clamps out-of-range fields cleanly', () => {
    const imported = parseSettingsBackup(
      JSON.stringify({
        targetWpm: 999,
        fallbackSpeed: 9.9,
        responsiveness: 'steady',
        rewindOnResume: 'yes',
      }),
    );

    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.settings.targetWpm).toBe(450);
    expect(imported.settings.fallbackSpeed).toBe(3.0);
    expect(imported.settings.responsiveness).toBe('steady');
    expect(imported.settings.rewindOnResume).toBe(false);
    expect(imported.settings.discountFillers).toBe(false);
    expect(imported.settings.easeTechnicalDensity).toBe(false);
    expect(imported.enabledSiteOrigins).toEqual([]);
  });

  it('rejects empty, oversized, malformed, foreign, or unrecognized JSON payloads', () => {
    expect(parseSettingsBackup('')).toEqual({
      ok: false,
      error: 'The selected backup file is empty.',
    });

    const huge = JSON.stringify({ targetWpm: 190, pad: 'a'.repeat(MAX_BACKUP_BYTES + 100) });
    expect(parseSettingsBackup(huge)).toEqual({
      ok: false,
      error: 'Backup file exceeds the 1 MB maximum size.',
    });

    expect(parseSettingsBackup('{not-valid-json')).toEqual({
      ok: false,
      error: 'Could not parse JSON from this file.',
    });

    expect(parseSettingsBackup('[]')).toEqual({
      ok: false,
      error: 'Backup JSON must contain a settings object.',
    });

    expect(parseSettingsBackup(JSON.stringify({ app: 'other-extension', targetWpm: 200 }))).toEqual(
      {
        ok: false,
        error: 'This file is not a Today Jr! settings backup.',
      },
    );

    expect(parseSettingsBackup(JSON.stringify({ hello: 'world' }))).toEqual({
      ok: false,
      error: 'No recognizable Today Jr! settings were found in this file.',
    });
  });

  it('blocks wildcard/credential origins, strips ports, and enforces 30-rule & 64-char category caps', () => {
    const imported = parseSettingsBackup(
      JSON.stringify({
        app: 'today-jr',
        formatVersion: 1,
        settings: {
          targetWpm: 200,
          discountFillers: true,
          categoryRules: Array.from({ length: 45 }, (_, i) => ({
            category: i === 0 ? `   ${'VeryLongCategoryName_'.repeat(5)}   ` : `Category ${i}`,
            mode: 'custom',
            targetWpm: 210,
          })),
        },
        enabledSiteOrigins: [
          'https://*/*',
          'http://*/*',
          'https://*.youtube.com/*',
          'https://user:pass@vimeo.com/*',
          'http://localhost:8080/*',
          'https://coursera.org/*',
        ],
      }),
    );

    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.enabledSiteOrigins).toEqual(['http://localhost/*', 'https://coursera.org/*']);
    expect(imported.settings.categoryRules).toHaveLength(30);
    expect(imported.settings.categoryRules[0].category.length).toBeLessThanOrEqual(64);
    expect(imported.settings.discountFillers).toBe(true);

    // Every single top-level key in DEFAULT_SETTINGS must be recognized dynamically
    const allDefaults = parseSettingsBackup(JSON.stringify({ easeTechnicalDensity: true }));
    expect(allDefaults.ok).toBe(true);
  });
});
