import { describe, expect, it } from 'vitest';
import {
  describeChannelMode,
  findCategoryRule,
  getChannelMode,
  removeCategoryRule,
  resolveEffectiveSettings,
  setCategoryRule,
  setChannelControlMode,
  updateScopedPaceSettings,
} from '../src/core/channel-settings';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/core/types';

describe('channel-settings', () => {
  it('detects global, custom, and off modes accurately', () => {
    const base = { ...DEFAULT_SETTINGS };
    expect(getChannelMode(base, 'UC_mkbhd')).toBe('global');

    const custom = setChannelControlMode(base, 'UC_mkbhd', 'Marques Brownlee', 'custom');
    expect(getChannelMode(custom, 'UC_mkbhd')).toBe('custom');
    expect(getChannelMode(custom, 'UC_other')).toBe('global');

    const off = setChannelControlMode(custom, 'UC_mkbhd', 'Marques Brownlee', 'off');
    expect(getChannelMode(off, 'UC_mkbhd')).toBe('off');
    expect(off.channelOverrides).toHaveLength(0);
    expect(off.ignoredChannels).toMatchObject([{ id: 'UC_mkbhd', name: 'Marques Brownlee' }]);
    expect(typeof off.ignoredChannels[0]?.updatedAt).toBe('number');
  });

  it('snapshots global pace when switching to custom and scopes edits without mutating global', () => {
    const base = {
      ...DEFAULT_SETTINGS,
      targetWpm: 190,
      silenceMode: 'natural' as const,
    };

    const withCustom = setChannelControlMode(base, 'UC_veritasium', 'Veritasium', 'custom');
    expect(withCustom.channelOverrides[0]).toMatchObject({
      id: 'UC_veritasium',
      name: 'Veritasium',
      targetWpm: 190,
      silenceMode: 'natural',
    });

    const editedCustom = updateScopedPaceSettings(withCustom, 'UC_veritasium', {
      targetWpm: 235,
      silenceMode: 'boost',
      silenceBoostSpeed: 2.6,
    });

    // Global settings remain untouched
    expect(editedCustom.targetWpm).toBe(190);
    expect(editedCustom.silenceMode).toBe('natural');

    // Custom channel resolves overridden settings; other channels resolve global settings
    const veritasiumEffective = resolveEffectiveSettings(editedCustom, 'UC_veritasium');
    expect(veritasiumEffective.targetWpm).toBe(235);
    expect(veritasiumEffective.silenceMode).toBe('boost');
    expect(veritasiumEffective.silenceBoostSpeed).toBe(2.6);

    const otherEffective = resolveEffectiveSettings(editedCustom, 'UC_other');
    expect(otherEffective.targetWpm).toBe(190);
    expect(otherEffective.silenceMode).toBe('natural');

    // Editing while in global mode updates global settings
    const editedGlobal = updateScopedPaceSettings(editedCustom, 'UC_other', { targetWpm: 205 });
    expect(editedGlobal.targetWpm).toBe(205);
    expect(resolveEffectiveSettings(editedGlobal, 'UC_veritasium').targetWpm).toBe(235);
  });

  it('clears rules cleanly and enforces mutual exclusivity in sanitizeSettings', () => {
    const dirty = sanitizeSettings({
      ignoredChannels: [
        { id: 'UC_dup', name: 'Dup Channel' },
        { id: 'UC_dup', name: 'Dup Channel Updated' },
      ],
      channelOverrides: [
        {
          id: 'UC_dup',
          name: 'Should Be Dropped',
          targetWpm: 240,
          minSpeed: 0.5,
          maxSpeed: 2.5,
          silenceMode: 'hold',
          silenceBoostSpeed: 2.2,
          autoSkipMusic: true,
        },
        {
          id: 'UC_custom',
          name: 'Custom Channel',
          targetWpm: 999,
          minSpeed: 0.01,
          maxSpeed: 0.5,
          silenceMode: 'boost',
          silenceBoostSpeed: 5.0,
          autoSkipMusic: false,
        },
      ],
    });

    expect(dirty.ignoredChannels).toEqual([{ id: 'UC_dup', name: 'Dup Channel Updated' }]);
    expect(dirty.channelOverrides).toHaveLength(1);
    expect(dirty.channelOverrides[0]).toMatchObject({
      id: 'UC_custom',
      targetWpm: 450,
      minSpeed: 0.1,
      maxSpeed: 1.0,
      silenceBoostSpeed: 4.0,
      autoSkipMusic: false,
    });

    const cleared = setChannelControlMode(dirty, 'UC_custom', 'Custom Channel', 'global');
    expect(cleared.channelOverrides).toHaveLength(0);
    expect(getChannelMode(cleared, 'UC_custom')).toBe('global');

    expect(describeChannelMode('global', 'MKBHD')).toContain('global settings');
    expect(describeChannelMode('custom', 'MKBHD')).toContain('apply only to MKBHD');
    expect(describeChannelMode('off', 'MKBHD')).toContain('turned off for MKBHD');
  });

  it('resolves category rules behind explicit channel rules and sanitizes case-insensitively', () => {
    let settings = setCategoryRule(DEFAULT_SETTINGS, 'education', 'custom', 220);
    settings = setCategoryRule(settings, 'Comedy', 'off');

    expect(findCategoryRule(settings, 'Education')).toEqual({
      category: 'Education',
      mode: 'custom',
      targetWpm: 220,
    });
    expect(findCategoryRule(settings, 'comedy')).toEqual({
      category: 'Comedy',
      mode: 'off',
    });

    // Global channel inherits matching custom category WPM
    expect(resolveEffectiveSettings(settings, 'UC_GENERIC_EDU', 'Education').targetWpm).toBe(220);

    // Explicit channel override beats category rule
    const withChannelOverride = updateScopedPaceSettings(
      setChannelControlMode(settings, 'UC_SLOW_PROF', 'Slow Prof', 'custom'),
      'UC_SLOW_PROF',
      { targetWpm: 165 },
    );
    expect(
      resolveEffectiveSettings(withChannelOverride, 'UC_SLOW_PROF', 'Education').targetWpm,
    ).toBe(165);

    // Removing a rule reverts to global
    const removed = removeCategoryRule(settings, 'Education');
    expect(findCategoryRule(removed, 'Education')).toBeNull();
    expect(resolveEffectiveSettings(removed, 'UC_GENERIC_EDU', 'Education').targetWpm).toBe(190);

    // Sanitizes recap bounds & deduplicates case-insensitively
    const clamped = sanitizeSettings({
      recapBackSec: 99,
      recapSpeed: 0.2,
      categoryRules: [
        { category: 'education', mode: 'custom', targetWpm: 999 },
        { category: 'Education', mode: 'custom', targetWpm: 205 },
      ],
    });
    expect(clamped.recapBackSec).toBe(15);
    expect(clamped.recapSpeed).toBe(0.5);
    expect(clamped.categoryRules).toEqual([
      { category: 'Education', mode: 'custom', targetWpm: 205 },
    ]);
  });

  it('updates active custom category WPM in global channel mode without overwriting global targetWpm', () => {
    const base = setCategoryRule(
      { ...DEFAULT_SETTINGS, targetWpm: 190, silenceMode: 'natural' },
      'Education',
      'custom',
      240,
    );

    const afterWpmEdit = updateScopedPaceSettings(
      base,
      'UC_GLOBAL_CHANNEL',
      { targetWpm: 255 },
      'Education',
    );
    expect(afterWpmEdit.targetWpm).toBe(190);
    expect(findCategoryRule(afterWpmEdit, 'Education')?.targetWpm).toBe(255);
    expect(resolveEffectiveSettings(afterWpmEdit, 'UC_GLOBAL_CHANNEL', 'Education').targetWpm).toBe(
      255,
    );

    // Non-WPM adjustments still apply to global settings
    const afterModeEdit = updateScopedPaceSettings(
      afterWpmEdit,
      'UC_GLOBAL_CHANNEL',
      { silenceMode: 'boost' },
      'Education',
    );
    expect(afterModeEdit.silenceMode).toBe('boost');
    expect(findCategoryRule(afterModeEdit, 'Education')?.targetWpm).toBe(255);
  });
});
