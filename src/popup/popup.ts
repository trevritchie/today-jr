import {
  findCategoryRule,
  getChannelMode,
  removeCategoryRule,
  resolveEffectiveSettings,
  setChannelControlMode,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import {
  ChannelControlMode,
  ChannelPaceSettings,
  DEFAULT_SETTINGS,
  LifetimeStats,
  OPTIMAL_LEARNING_WPM,
  RuntimeMessage,
  SilenceMode,
  TodayJrSettings,
  VideoTelemetry,
} from '../core/types';
import { resolveDualSpeedBounds, SPEED_AXIS_MAX, SPEED_AXIS_MIN } from '../core/ui-helpers';
import {
  getExt,
  hasOriginPermission,
  hasYouTubeHostPermission,
  openOptionsPage,
  openShortcutSettings,
  requestOriginPermission,
  requestYouTubeHostPermission,
} from '../shared/browser-api';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import { isYouTubeUrl, normalizeSiteOriginPattern } from '../shared/site-permissions';
import {
  createEmptyLifetimeStats,
  loadLifetimeStats,
  onStatsChanged,
  resetLifetimeStats,
} from '../shared/stats-store';
import { getPopupElements } from './dom';
import { createPopupLiveTools } from './live-tools';
import {
  ActiveSiteContext,
  clearResetConfirmationUi,
  renderSettingsView,
  renderShortcutBadge,
  renderStatsView,
  renderTelemetryView,
  ScopeTarget,
} from './render';

const DEFAULT_EMPTY_MESSAGE = 'Waiting for a YouTube video · Settings synced';
const els = getPopupElements();
const settingsWriter = createSettingsWriter({ throttleMs: 1000 });
const autoInjectedTabs = new Set<number>();

let currentSettings: TodayJrSettings = { ...DEFAULT_SETTINGS };
let lifetimeStats: LifetimeStats = createEmptyLifetimeStats();
let lastTelemetry: VideoTelemetry | null = null;
let activeTabId: number | null = null;
let activeChannel: ScopeTarget | null = null;
let activeSiteContext: ActiveSiteContext | null = null;
let unsubscribeSettings: (() => void) | null = null;
let unsubscribeStats: (() => void) | null = null;
let telemetryIntervalId: number | null = null;
let quickPollTimer: number | null = null;
let resetConfirmTimer: number | null = null;

const liveTools = createPopupLiveTools(els, (nextTelemetry) => {
  applyTelemetry(nextTelemetry);
});

function clearResetConfirmation(): void {
  if (resetConfirmTimer !== null) {
    window.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
  clearResetConfirmationUi(els.resetStatsBtn);
}

function getDisplayedSettings(): TodayJrSettings {
  return resolveEffectiveSettings(currentSettings, activeChannel?.id, lastTelemetry?.category);
}

function renderSettings(): void {
  renderSettingsView(
    els,
    currentSettings,
    activeChannel,
    activeSiteContext,
    lastTelemetry?.category,
  );
}

function renderStats(): void {
  renderStatsView(els, lifetimeStats, lastTelemetry?.unsavedDeltaSec ?? 0, clearResetConfirmation);
}

function applyTelemetry(
  telemetry: VideoTelemetry | null,
  emptyMessage = DEFAULT_EMPTY_MESSAGE,
): void {
  lastTelemetry = telemetry;
  activeChannel = renderTelemetryView(els, {
    telemetry,
    emptyMessage,
    currentSettings,
    lifetimeStats,
    prevChannel: activeChannel,
    activeSiteContext,
    onClearResetConfirmation: clearResetConfirmation,
  });
  liveTools.syncTelemetry(telemetry, activeTabId);
}

function scheduleQuickTelemetryRefresh(): void {
  if (quickPollTimer !== null) {
    window.clearTimeout(quickPollTimer);
  }
  quickPollTimer = window.setTimeout(() => {
    quickPollTimer = null;
    void pollActiveTabTelemetry();
  }, 80);
}

function saveSettings(next: TodayJrSettings, immediate = true): void {
  currentSettings = settingsWriter.save(next);
  renderSettings();
  if (immediate) {
    void settingsWriter.flush();
    scheduleQuickTelemetryRefresh();
  }
}

function savePacePatch(patch: Partial<ChannelPaceSettings>, immediate = true): void {
  if (
    'targetWpm' in patch &&
    lastTelemetry?.videoTargetWpmOverride != null &&
    activeTabId !== null
  ) {
    void (async () => {
      try {
        await getExt().tabs.sendMessage(activeTabId as number, {
          type: 'TJ_CLEAR_FIT_TO_TIME',
        } satisfies RuntimeMessage);
      } catch {
        // Ignore if active tab changed
      }
    })();
  }
  saveSettings(
    updateScopedPaceSettings(currentSettings, activeChannel?.id, patch, lastTelemetry?.category),
    immediate,
  );
}

async function pollActiveTabTelemetry(): Promise<void> {
  try {
    const ext = getExt();
    const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.id !== 'number' || !tab.url) {
      activeTabId = null;
      activeSiteContext = null;
      applyTelemetry(null);
      return;
    }

    activeTabId = tab.id;
    if (isYouTubeUrl(tab.url)) {
      activeSiteContext = null;
      const response = (await ext.tabs.sendMessage(tab.id, {
        type: 'TJ_GET_TELEMETRY',
      } satisfies RuntimeMessage)) as { telemetry?: VideoTelemetry } | undefined;
      applyTelemetry(response?.telemetry ?? null);
      return;
    }

    const siteInfo = normalizeSiteOriginPattern(tab.url);
    if (!siteInfo) {
      activeSiteContext = null;
      applyTelemetry(null);
      return;
    }

    const granted = await hasOriginPermission(siteInfo.originPattern, false);
    if (!granted) {
      try {
        const embedRes = (await ext.tabs.sendMessage(tab.id, {
          type: 'TJ_GET_TELEMETRY',
        } satisfies RuntimeMessage)) as { telemetry?: VideoTelemetry } | undefined;
        if (embedRes?.telemetry?.videoId && embedRes.telemetry.sourceKind !== 'generic') {
          activeSiteContext = null;
          applyTelemetry(embedRes.telemetry);
          return;
        }
      } catch {
        // No active YouTube embed responding on this tab
      }
      activeSiteContext = { ...siteInfo, tabId: tab.id, permissionGranted: false };
      applyTelemetry(null);
      return;
    }

    activeSiteContext = { ...siteInfo, tabId: tab.id, permissionGranted: true };
    const emptySiteMsg = `No captioned HTML5 video detected on ${siteInfo.hostname}`;
    try {
      const response = (await ext.tabs.sendMessage(tab.id, {
        type: 'TJ_GET_TELEMETRY',
      } satisfies RuntimeMessage)) as { telemetry?: VideoTelemetry } | undefined;
      if (response?.telemetry?.videoId && response.telemetry.sourceKind !== 'generic') {
        activeSiteContext = null;
      }
      applyTelemetry(response?.telemetry ?? null, emptySiteMsg);
    } catch {
      if (!autoInjectedTabs.has(tab.id)) {
        autoInjectedTabs.add(tab.id);
        void (async () => {
          try {
            await ext.runtime.sendMessage({
              type: 'TJ_SYNC_SITE_SCRIPTS',
              tabId: tab.id,
              originPattern: siteInfo.originPattern,
            } satisfies RuntimeMessage);
          } catch {
            // Worker may initialize asynchronously on next poll
          }
        })();
        scheduleQuickTelemetryRefresh();
      }
      applyTelemetry(null, emptySiteMsg);
    }
  } catch {
    applyTelemetry(null);
  }
}

function wireEventListeners(): void {
  els.enabledToggle.addEventListener('change', () => {
    saveSettings({ ...currentSettings, enabled: els.enabledToggle.checked });
  });

  els.scopeUseGlobalBtn.addEventListener('click', () => {
    if (activeChannel && getChannelMode(currentSettings, activeChannel.id) === 'custom') {
      saveSettings(
        setChannelControlMode(currentSettings, activeChannel.id, activeChannel.name, 'global'),
      );
      return;
    }
    const activeCat = lastTelemetry?.category;
    if (activeCat && findCategoryRule(currentSettings, activeCat)?.mode === 'custom') {
      saveSettings(removeCategoryRule(currentSettings, activeCat));
    }
  });

  els.grantPermissionBtn.addEventListener('click', () => {
    const reqPromise = requestYouTubeHostPermission();
    void (async () => {
      const granted = await reqPromise;
      els.permissionBanner.hidden = granted;
      if (granted) {
        void pollActiveTabTelemetry();
      }
    })();
  });

  els.enableSiteBtn.addEventListener('click', () => {
    const site = activeSiteContext;
    if (!site) return;
    // Call permissions.request synchronously inside the click callback to preserve user gesture
    const reqPromise = requestOriginPermission(site.originPattern);
    void (async () => {
      const granted = await reqPromise;
      if (!granted) return;
      site.permissionGranted = true;
      autoInjectedTabs.add(site.tabId);
      try {
        await getExt().runtime.sendMessage({
          type: 'TJ_SYNC_SITE_SCRIPTS',
          tabId: site.tabId,
          originPattern: site.originPattern,
        } satisfies RuntimeMessage);
      } catch {
        // Background onAdded listener also registers & injects cleanly
      }
      scheduleQuickTelemetryRefresh();
    })();
  });

  els.revokeSiteBtn.addEventListener('click', () => {
    const site = activeSiteContext;
    if (!site || !site.permissionGranted) return;
    void (async () => {
      try {
        await getExt().runtime.sendMessage({
          type: 'TJ_REVOKE_SITE',
          originPattern: site.originPattern,
        } satisfies RuntimeMessage);
      } catch {
        // Ignore if worker inactive
      }
      autoInjectedTabs.delete(site.tabId);
      activeChannel = null;
      await pollActiveTabTelemetry();
    })();
  });

  els.wpmStepDown.addEventListener('click', () => {
    savePacePatch({ targetWpm: getDisplayedSettings().targetWpm - 5 });
  });

  els.wpmStepUp.addEventListener('click', () => {
    savePacePatch({ targetWpm: getDisplayedSettings().targetWpm + 5 });
  });

  els.targetWpmRange.addEventListener('input', () => {
    savePacePatch({ targetWpm: Number(els.targetWpmRange.value) }, false);
  });
  els.targetWpmRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.resetOptimalWpmBtn.addEventListener('click', () => {
    savePacePatch({ targetWpm: OPTIMAL_LEARNING_WPM });
  });

  for (const btn of els.presetButtons) {
    btn.addEventListener('click', () => {
      const wpm = Number(btn.dataset.wpm ?? OPTIMAL_LEARNING_WPM);
      savePacePatch({ targetWpm: wpm });
    });
  }

  els.minSpeedRange.addEventListener('input', () => {
    const displayed = getDisplayedSettings();
    const bounds = resolveDualSpeedBounds(
      'min',
      Number(els.minSpeedRange.value),
      displayed.maxSpeed,
    );
    els.minSpeedRange.value = String(bounds.minSpeed);
    savePacePatch({ minSpeed: bounds.minSpeed, maxSpeed: bounds.maxSpeed }, false);
  });
  els.minSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.maxSpeedRange.addEventListener('input', () => {
    const displayed = getDisplayedSettings();
    const bounds = resolveDualSpeedBounds(
      'max',
      displayed.minSpeed,
      Number(els.maxSpeedRange.value),
    );
    els.maxSpeedRange.value = String(bounds.maxSpeed);
    savePacePatch({ minSpeed: bounds.minSpeed, maxSpeed: bounds.maxSpeed }, false);
  });
  els.maxSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.dualRangeTrack.addEventListener('click', (event: MouseEvent) => {
    const rect = els.dualRangeTrack.getBoundingClientRect();
    if (rect.width <= 0) return;
    const displayed = getDisplayedSettings();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const clickedVal = SPEED_AXIS_MIN + ratio * (SPEED_AXIS_MAX - SPEED_AXIS_MIN);
    const distToMin = Math.abs(clickedVal - displayed.minSpeed);
    const distToMax = Math.abs(clickedVal - displayed.maxSpeed);

    const changed: 'min' | 'max' = distToMin <= distToMax && clickedVal <= 2.0 ? 'min' : 'max';
    const bounds = resolveDualSpeedBounds(
      changed,
      changed === 'min' ? clickedVal : displayed.minSpeed,
      changed === 'max' ? clickedVal : displayed.maxSpeed,
    );
    savePacePatch({ minSpeed: bounds.minSpeed, maxSpeed: bounds.maxSpeed });
  });

  for (const btn of els.silenceButtons) {
    btn.addEventListener('click', () => {
      savePacePatch({ silenceMode: btn.dataset.silence as SilenceMode });
    });
  }

  els.silenceBoostRange.addEventListener('input', () => {
    savePacePatch({ silenceBoostSpeed: Number(els.silenceBoostRange.value) }, false);
  });
  els.silenceBoostRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.autoSkipMusicCheck.addEventListener('change', () => {
    savePacePatch({ autoSkipMusic: els.autoSkipMusicCheck.checked });
  });

  els.showToolbarBadgeCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, showToolbarBadge: els.showToolbarBadgeCheck.checked });
  });

  els.showPlayerTimeLeftCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, showPlayerTimeLeft: els.showPlayerTimeLeftCheck.checked });
  });

  els.showGenericFloatingBadgeCheck.addEventListener('change', () => {
    saveSettings({
      ...currentSettings,
      showGenericFloatingBadge: els.showGenericFloatingBadgeCheck.checked,
    });
  });

  els.resetStatsBtn.addEventListener('click', () => {
    if (els.resetStatsBtn.dataset.confirming !== 'true') {
      els.resetStatsBtn.dataset.confirming = 'true';
      els.resetStatsBtn.textContent = 'Confirm?';
      resetConfirmTimer = window.setTimeout(() => {
        clearResetConfirmation();
      }, 4000);
      return;
    }

    clearResetConfirmation();
    void (async () => {
      try {
        const res = (await getExt().runtime.sendMessage({ type: 'TJ_RESET_STATS' })) as
          { ok?: boolean; stats?: LifetimeStats } | undefined;
        lifetimeStats = res?.stats ?? createEmptyLifetimeStats();
      } catch {
        lifetimeStats = await resetLifetimeStats();
      }
      renderStats();
    })();
  });

  for (const btn of els.channelModeButtons) {
    btn.addEventListener('click', () => {
      if (!activeChannel) return;
      const mode = btn.dataset.channelMode as ChannelControlMode;
      saveSettings(
        setChannelControlMode(currentSettings, activeChannel.id, activeChannel.name, mode),
      );
    });
  }

  els.resumeAutoBtn.addEventListener('click', () => {
    if (activeTabId === null) return;
    void (async () => {
      try {
        const res = (await getExt().tabs.sendMessage(activeTabId as number, {
          type: 'TJ_CLEAR_MANUAL_OVERRIDE',
        } satisfies RuntimeMessage)) as { telemetry?: VideoTelemetry } | undefined;
        if (res?.telemetry) applyTelemetry(res.telemetry);
      } catch {
        // Ignore if tab closed
      }
    })();
  });

  unsubscribeSettings = onSettingsChanged((merged) => {
    if (settingsWriter.hasPending() || settingsWriter.matchesLastWritten(merged)) {
      return;
    }
    settingsWriter.syncObserved(merged);
    currentSettings = merged;
    renderSettings();
  });

  unsubscribeStats = onStatsChanged((next) => {
    lifetimeStats = next;
    renderStats();
  });

  window.addEventListener('pagehide', () => {
    liveTools.dispose();
    void settingsWriter.flush();
    unsubscribeSettings?.();
    unsubscribeSettings = null;
    unsubscribeStats?.();
    unsubscribeStats = null;
    if (telemetryIntervalId !== null) {
      window.clearInterval(telemetryIntervalId);
      telemetryIntervalId = null;
    }
    if (quickPollTimer !== null) {
      window.clearTimeout(quickPollTimer);
      quickPollTimer = null;
    }
    if (resetConfirmTimer !== null) {
      window.clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
  });

  els.customizeShortcutsBtn.addEventListener('click', () => {
    void (async () => {
      try {
        await openShortcutSettings();
      } catch {
        // Ignore in preview/test environments
      }
    })();
  });

  els.openOptionsBtn.addEventListener('click', () => {
    void (async () => {
      try {
        await openOptionsPage();
      } catch {
        // Ignore in preview/test environments
      }
    })();
  });
}

async function syncCommandShortcuts(): Promise<void> {
  try {
    const commands = await getExt().commands?.getAll?.();
    if (!Array.isArray(commands) || commands.length === 0) return;

    const toggleCmd = commands.find((c) => c.name === 'toggle-enabled');
    const incCmd = commands.find((c) => c.name === 'increase-wpm');
    const decCmd = commands.find((c) => c.name === 'decrease-wpm');

    if (toggleCmd) {
      renderShortcutBadge(els.shortcutToggleWrap, toggleCmd.shortcut ?? '', 'Toggle');
    }

    const incKey = incCmd?.shortcut ?? '';
    const decKey = decCmd?.shortcut ?? '';
    const combinedWpm = incKey && decKey ? `${incKey} / ${decKey}` : incKey || decKey || '';
    renderShortcutBadge(els.shortcutWpmWrap, combinedWpm, '±10 wpm');
  } catch {
    // Keep fallback labels if commands API is unavailable
  }
}

async function syncHostPermissionBanner(): Promise<void> {
  els.permissionBanner.hidden = await hasYouTubeHostPermission();
}

async function initPopup(): Promise<void> {
  try {
    const [loadedSettings, loadedStats] = await Promise.all([loadSettings(), loadLifetimeStats()]);
    currentSettings = loadedSettings;
    lifetimeStats = loadedStats;
    settingsWriter.syncObserved(currentSettings);
  } catch {
    currentSettings = { ...DEFAULT_SETTINGS };
    lifetimeStats = createEmptyLifetimeStats();
  }

  renderSettings();
  renderStats();
  wireEventListeners();
  void syncHostPermissionBanner();
  void syncCommandShortcuts();
  await pollActiveTabTelemetry();
  telemetryIntervalId = window.setInterval(() => {
    void pollActiveTabTelemetry();
  }, 500);
}

void initPopup();
