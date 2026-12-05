import {
  ChannelControlMode,
  ChannelOverride,
  ChannelPaceSettings,
  sanitizeSettings,
  TodayJrSettings,
} from './types';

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
 * Resolves effective pacing settings for the active channel, merging custom overrides if present.
 */
export function resolveEffectiveSettings(
  settings: TodayJrSettings,
  channelId?: string | null,
): TodayJrSettings {
  const id = channelId?.trim();
  if (!id) return settings;
  const override = settings.channelOverrides.find((ch) => ch.id === id);
  if (!override) return settings;
  return {
    ...settings,
    ...pickPaceSettings(override),
  };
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
 * Applies a pace-settings patch either to the active custom channel override or to global settings.
 */
export function updateScopedPaceSettings(
  settings: TodayJrSettings,
  channelId: string | null | undefined,
  patch: Partial<ChannelPaceSettings>,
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

  return sanitizeSettings({
    ...settings,
    ...patch,
  });
}

/**
 * Removes any custom or off rule for a channel, returning it to global settings.
 */
export function removeChannelRule(
  settings: TodayJrSettings,
  channelId: string,
): TodayJrSettings {
  const id = channelId.trim();
  if (!id) return settings;
  return sanitizeSettings({
    ...settings,
    ignoredChannels: settings.ignoredChannels.filter((ch) => ch.id !== id),
    channelOverrides: settings.channelOverrides.filter((ch) => ch.id !== id),
  });
}

/**
 * Returns a concise plain-English caption describing the channel's active mode.
 */
export function describeChannelMode(
  mode: ChannelControlMode,
  channelName?: string,
): string {
  const label = channelName?.trim() || 'this channel';
  if (mode === 'custom') {
    return `Changes above apply only to ${label}.`;
  }
  if (mode === 'off') {
    return `Today Jr! is turned off for ${label}.`;
  }
  return `Using global settings on ${label}.`;
}
