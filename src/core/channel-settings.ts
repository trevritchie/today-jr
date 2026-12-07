import {
  CategoryRule,
  CategoryRuleMode,
  ChannelControlMode,
  ChannelOverride,
  ChannelPaceSettings,
  IgnoredChannel,
  sanitizeSettings,
  TodayJrSettings,
} from './types';

export const MAX_CHANNEL_RULES = 1000;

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

function pickPaceSettings(source: ChannelPaceSettings): ChannelPaceSettings {
  return {
    targetWpm: source.targetWpm,
    minSpeed: source.minSpeed,
    maxSpeed: source.maxSpeed,
    silenceMode: source.silenceMode,
    silenceBoostSpeed: source.silenceBoostSpeed,
    autoSkipMusic: source.autoSkipMusic,
  };
}

/**
 * Returns the active control mode for a YouTube channel: global, custom, or off.
 */
export function getChannelMode(
  settings: TodayJrSettings,
  channelId?: string | null,
): ChannelControlMode {
  const id = channelId?.trim();
  if (!id) return 'global';
  if (settings.ignoredChannels.some((ch) => ch.id === id)) return 'off';
  if (settings.channelOverrides.some((ch) => ch.id === id)) return 'custom';
  return 'global';
}

/**
 * Looks up an active YouTube category rule case-insensitively, or `null` when none exists.
 */
export function findCategoryRule(
  settings: TodayJrSettings,
  category?: string | null,
): CategoryRule | null {
  const trimmed = category?.trim().toLowerCase();
  if (!trimmed) return null;
  return settings.categoryRules.find((r) => r.category.trim().toLowerCase() === trimmed) ?? null;
}

/**
 * Creates, updates, or clears a YouTube category auto-rule (`global`, `custom`, or `off`).
 */
export function setCategoryRule(
  settings: TodayJrSettings,
  category: string,
  mode: CategoryRuleMode,
  targetWpm?: number,
): TodayJrSettings {
  const trimmed = category.trim();
  if (!trimmed) return settings;
  const key = trimmed.toLowerCase();
  const nextRules = settings.categoryRules.filter((r) => r.category.trim().toLowerCase() !== key);

  if (mode === 'off') {
    nextRules.push({ category: trimmed, mode: 'off' });
  } else if (mode === 'custom') {
    nextRules.push({
      category: trimmed,
      mode: 'custom',
      targetWpm: targetWpm ?? settings.targetWpm,
    });
  }

  return sanitizeSettings({
    ...settings,
    categoryRules: nextRules,
  });
}

/**
 * Removes a YouTube category rule, reverting that category to global settings.
 */
export function removeCategoryRule(settings: TodayJrSettings, category: string): TodayJrSettings {
  return setCategoryRule(settings, category, 'global');
}

/**
 * Resolves effective pacing settings for the active channel/category:
 * explicit channel rule > matching category rule > global settings.
 */
export function resolveEffectiveSettings(
  settings: TodayJrSettings,
  channelId?: string | null,
  category?: string | null,
): TodayJrSettings {
  const id = channelId?.trim();
  if (id) {
    const mode = getChannelMode(settings, id);
    if (mode === 'custom') {
      const override = settings.channelOverrides.find((ch) => ch.id === id);
      if (override) {
        return {
          ...settings,
          ...pickPaceSettings(override),
        };
      }
    }
    if (mode === 'off') {
      return settings;
    }
  }

  const catRule = findCategoryRule(settings, category);
  if (catRule?.mode === 'custom' && typeof catRule.targetWpm === 'number') {
    return {
      ...settings,
      targetWpm: catRule.targetWpm,
    };
  }

  return settings;
}

/**
 * Switches a channel between global, custom (this channel), and off modes.
 */
export function setChannelControlMode(
  settings: TodayJrSettings,
  channelId: string,
  channelName: string,
  mode: ChannelControlMode,
): TodayJrSettings {
  const id = channelId.trim();
  if (!id) return settings;
  const name = channelName.trim() || id;

  const nextIgnored = settings.ignoredChannels.filter((ch) => ch.id !== id);
  const nextOverrides = settings.channelOverrides.filter((ch) => ch.id !== id);

  const now = Date.now();
  if (mode === 'off') {
    nextIgnored.push({ id, name, updatedAt: now });
  } else if (mode === 'custom') {
    const existing = settings.channelOverrides.find((ch) => ch.id === id);
    const nextOverride: ChannelOverride = existing
      ? { ...existing, id, name, updatedAt: now }
      : { id, name, updatedAt: now, ...pickPaceSettings(settings) };
    nextOverrides.push(nextOverride);
  }

  return sanitizeSettings({
    ...settings,
    ignoredChannels: nextIgnored,
    channelOverrides: nextOverrides,
  });
}

/**
 * Applies a pace-settings patch to an active custom channel override, an active custom category
 * rule (`targetWpm`), or global settings.
 */
export function updateScopedPaceSettings(
  settings: TodayJrSettings,
  channelId: string | null | undefined,
  patch: Partial<ChannelPaceSettings>,
  activeCategory?: string | null,
): TodayJrSettings {
  const id = channelId?.trim();
  if (id && getChannelMode(settings, id) === 'custom') {
    const now = Date.now();
    const nextOverrides = settings.channelOverrides.map((ch) =>
      ch.id === id ? { ...ch, ...patch, updatedAt: now } : ch,
    );
    return sanitizeSettings({
      ...settings,
      channelOverrides: nextOverrides,
    });
  }

  const catRule = findCategoryRule(settings, activeCategory);
  if (catRule?.mode === 'custom' && typeof patch.targetWpm === 'number') {
    const { targetWpm, ...restPatch } = patch;
    const updatedCategorySettings = setCategoryRule(
      settings,
      catRule.category,
      'custom',
      targetWpm,
    );
    if (Object.keys(restPatch).length === 0) {
      return updatedCategorySettings;
    }
    return sanitizeSettings({
      ...updatedCategorySettings,
      ...restPatch,
    });
  }

  return sanitizeSettings({
    ...settings,
    ...patch,
  });
}

/**
 * Returns a concise plain-English caption describing the channel's active mode.
 */
export function describeChannelMode(mode: ChannelControlMode, channelName?: string): string {
  const label = channelName?.trim() || 'this channel';
  if (mode === 'custom') {
    return `Changes above apply only to ${label}.`;
  }
  if (mode === 'off') {
    return `Today Jr! is turned off for ${label}.`;
  }
  return `Using global settings on ${label}.`;
}
