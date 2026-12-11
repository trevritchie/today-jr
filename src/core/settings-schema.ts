import type {
  CategoryRule,
  ChannelOverride,
  ChannelPaceSettings,
  IgnoredChannel,
  PaceResponsiveness,
  SilenceMode,
  TodayJrSettings,
} from './types';

export const SETTINGS_SCHEMA_VERSION = 2;

/**
 * Research-backed default listening pace for learning & comprehension:
 * balances attention/engagement (preventing mind-wandering below ~160 WPM)
 * with full working-memory retention (below the ~225-275 WPM cognitive load rise).
 */
export const OPTIMAL_LEARNING_WPM = 190;

export const SETTING_BOUNDS = {
  targetWpm: { min: 80, max: 450 },
  minSpeed: { min: 0.1, max: 2.0 },
  maxSpeed: { min: 1.0, max: 4.0 },
  silenceBoostSpeed: { min: 1.0, max: 4.0 },
  fallbackSpeed: { min: 0.5, max: 3.0 },
  recapBackSec: { min: 2, max: 15 },
  recapSpeed: { min: 0.5, max: 1.25 },
  maxCategoryRules: 30,
  maxCategoryNameLength: 64,
} as const;

export const YOUTUBE_CATEGORIES = [
  'Education',
  'Science & Technology',
  'News & Politics',
  'Howto & Style',
  'People & Blogs',
  'Comedy',
  'Entertainment',
  'Film & Animation',
  'Gaming',
  'Sports',
  'Travel & Events',
  'Autos & Vehicles',
  'Pets & Animals',
  'Nonprofits & Activism',
] as const;

export const DEFAULT_SETTINGS: TodayJrSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  enabled: true,
  targetWpm: OPTIMAL_LEARNING_WPM,
  minSpeed: 0.85,
  maxSpeed: 2.25,
  silenceMode: 'natural',
  silenceBoostSpeed: 2.2,
  autoSkipMusic: true,
  showToolbarBadge: false,
  showPlayerTimeLeft: false,
  showGenericFloatingBadge: false,
  fallbackSpeed: 1.0,
  responsiveness: 'balanced',
  rewindOnResume: false,
  recapBackSec: 5,
  recapSpeed: 1.0,
  discountFillers: false,
  easeTechnicalDensity: false,
  categoryRules: [],
  ignoredChannels: [],
  channelOverrides: [],
};

const CANONICAL_CATEGORY_MAP = new Map<string, string>(
  YOUTUBE_CATEGORIES.map((category) => [category.toLowerCase(), category]),
);

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isSilenceMode(value: unknown): value is SilenceMode {
  return value === 'natural' || value === 'hold' || value === 'boost';
}

function isPaceResponsiveness(value: unknown): value is PaceResponsiveness {
  return value === 'steady' || value === 'balanced' || value === 'snappy';
}

function sanitizeCategoryRules(raw: unknown, defaultWpm: number): CategoryRule[] {
  if (!Array.isArray(raw)) return [];
  const rulesByKey = new Map<string, CategoryRule>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawCategory = (item as Partial<CategoryRule>).category;
    if (typeof rawCategory !== 'string' || !rawCategory.trim()) continue;
    const trimmed = rawCategory.trim().slice(0, SETTING_BOUNDS.maxCategoryNameLength).trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (rulesByKey.size >= SETTING_BOUNDS.maxCategoryRules && !rulesByKey.has(key)) {
      continue;
    }

    const canonical = CANONICAL_CATEGORY_MAP.get(key) ?? trimmed;
    const mode = (item as Partial<CategoryRule>).mode;
    if (mode !== 'custom' && mode !== 'off') continue;

    if (mode === 'off') {
      rulesByKey.set(key, { category: canonical, mode: 'off' });
    } else {
      const rawWpm = (item as Partial<CategoryRule>).targetWpm;
      const targetWpm = Math.round(
        clampNumber(
          typeof rawWpm === 'number' && Number.isFinite(rawWpm) ? rawWpm : defaultWpm,
          SETTING_BOUNDS.targetWpm.min,
          SETTING_BOUNDS.targetWpm.max,
        ),
      );
      rulesByKey.set(key, { category: canonical, mode: 'custom', targetWpm });
    }
  }
  return Array.from(rulesByKey.values());
}

function sanitizePaceSettings(
  input: Partial<ChannelPaceSettings>,
  fallback: ChannelPaceSettings,
): ChannelPaceSettings {
  const minSpeed = clampNumber(
    typeof input.minSpeed === 'number' && Number.isFinite(input.minSpeed)
      ? Math.round(input.minSpeed * 20) / 20
      : fallback.minSpeed,
    SETTING_BOUNDS.minSpeed.min,
    SETTING_BOUNDS.minSpeed.max,
  );
  const rawMax = clampNumber(
    typeof input.maxSpeed === 'number' && Number.isFinite(input.maxSpeed)
      ? Math.round(input.maxSpeed * 20) / 20
      : fallback.maxSpeed,
    SETTING_BOUNDS.maxSpeed.min,
    SETTING_BOUNDS.maxSpeed.max,
  );
  const maxSpeed = Math.max(minSpeed, rawMax);

  const targetWpm = Math.round(
    clampNumber(
      typeof input.targetWpm === 'number' && Number.isFinite(input.targetWpm)
        ? input.targetWpm
        : fallback.targetWpm,
      SETTING_BOUNDS.targetWpm.min,
      SETTING_BOUNDS.targetWpm.max,
    ),
  );

  const silenceBoostSpeed = clampNumber(
    typeof input.silenceBoostSpeed === 'number' && Number.isFinite(input.silenceBoostSpeed)
      ? Math.round(input.silenceBoostSpeed * 20) / 20
      : fallback.silenceBoostSpeed,
    SETTING_BOUNDS.silenceBoostSpeed.min,
    SETTING_BOUNDS.silenceBoostSpeed.max,
  );

  return {
    targetWpm,
    minSpeed,
    maxSpeed,
    silenceMode: isSilenceMode(input.silenceMode) ? input.silenceMode : fallback.silenceMode,
    silenceBoostSpeed,
    autoSkipMusic:
      typeof input.autoSkipMusic === 'boolean' ? input.autoSkipMusic : fallback.autoSkipMusic,
  };
}

/**
 * Normalizes and clamps persisted or partial user settings to safe ranges.
 */
export function sanitizeSettings(partial?: Partial<TodayJrSettings> | null): TodayJrSettings {
  const input = partial ?? {};
  const globalPace = sanitizePaceSettings(input, DEFAULT_SETTINGS);

  const fallbackSpeed = clampNumber(
    typeof input.fallbackSpeed === 'number' && Number.isFinite(input.fallbackSpeed)
      ? Math.round(input.fallbackSpeed * 20) / 20
      : DEFAULT_SETTINGS.fallbackSpeed,
    SETTING_BOUNDS.fallbackSpeed.min,
    SETTING_BOUNDS.fallbackSpeed.max,
  );

  const ignoredMap = new Map<string, IgnoredChannel>();
  if (Array.isArray(input.ignoredChannels)) {
    for (const ch of input.ignoredChannels) {
      if (!ch || typeof ch.id !== 'string' || !ch.id.trim()) continue;
      const id = ch.id.trim();
      const name = typeof ch.name === 'string' && ch.name.trim() ? ch.name.trim() : id;
      const updatedAt =
        typeof ch.updatedAt === 'number' && Number.isFinite(ch.updatedAt)
          ? ch.updatedAt
          : undefined;
      ignoredMap.set(id, updatedAt !== undefined ? { id, name, updatedAt } : { id, name });
    }
  }
  const ignoredChannels = Array.from(ignoredMap.values());

  const overrideMap = new Map<string, ChannelOverride>();
  if (Array.isArray(input.channelOverrides)) {
    for (const ch of input.channelOverrides) {
      if (!ch || typeof ch.id !== 'string' || !ch.id.trim()) continue;
      const id = ch.id.trim();
      if (ignoredMap.has(id)) continue;
      const name = typeof ch.name === 'string' && ch.name.trim() ? ch.name.trim() : id;
      const updatedAt =
        typeof ch.updatedAt === 'number' && Number.isFinite(ch.updatedAt)
          ? ch.updatedAt
          : undefined;
      overrideMap.set(id, {
        id,
        name,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...sanitizePaceSettings(ch, globalPace),
      });
    }
  }

  return {
    schemaVersion:
      typeof input.schemaVersion === 'number' && Number.isFinite(input.schemaVersion)
        ? Math.max(1, Math.round(input.schemaVersion))
        : SETTINGS_SCHEMA_VERSION,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_SETTINGS.enabled,
    ...globalPace,
    showToolbarBadge:
      typeof input.showToolbarBadge === 'boolean'
        ? input.showToolbarBadge
        : DEFAULT_SETTINGS.showToolbarBadge,
    showPlayerTimeLeft:
      typeof input.showPlayerTimeLeft === 'boolean'
        ? input.showPlayerTimeLeft
        : DEFAULT_SETTINGS.showPlayerTimeLeft,
    showGenericFloatingBadge:
      typeof input.showGenericFloatingBadge === 'boolean'
        ? input.showGenericFloatingBadge
        : DEFAULT_SETTINGS.showGenericFloatingBadge,
    fallbackSpeed,
    responsiveness: isPaceResponsiveness(input.responsiveness)
      ? input.responsiveness
      : DEFAULT_SETTINGS.responsiveness,
    rewindOnResume:
      typeof input.rewindOnResume === 'boolean'
        ? input.rewindOnResume
        : DEFAULT_SETTINGS.rewindOnResume,
    recapBackSec: Math.round(
      clampNumber(
        typeof input.recapBackSec === 'number' && Number.isFinite(input.recapBackSec)
          ? input.recapBackSec
          : DEFAULT_SETTINGS.recapBackSec,
        SETTING_BOUNDS.recapBackSec.min,
        SETTING_BOUNDS.recapBackSec.max,
      ),
    ),
    recapSpeed: clampNumber(
      typeof input.recapSpeed === 'number' && Number.isFinite(input.recapSpeed)
        ? Math.round(input.recapSpeed * 20) / 20
        : DEFAULT_SETTINGS.recapSpeed,
      SETTING_BOUNDS.recapSpeed.min,
      SETTING_BOUNDS.recapSpeed.max,
    ),
    discountFillers:
      typeof input.discountFillers === 'boolean'
        ? input.discountFillers
        : DEFAULT_SETTINGS.discountFillers,
    easeTechnicalDensity:
      typeof input.easeTechnicalDensity === 'boolean'
        ? input.easeTechnicalDensity
        : DEFAULT_SETTINGS.easeTechnicalDensity,
    categoryRules: sanitizeCategoryRules(input.categoryRules, globalPace.targetWpm),
    ignoredChannels,
    channelOverrides: Array.from(overrideMap.values()),
  };
}
