import {
  describeChannelMode,
  getChannelMode,
  resolveEffectiveSettings,
  setChannelControlMode,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import {
  formatClockRemaining,
  formatCompactSaved,
  formatFinishTime,
  formatSavedDeltaLabel,
  formatShortStat,
} from '../core/duration-predictor';
import {
  ChannelControlMode,
  ChannelPaceSettings,
  ControllerStatus,
  DEFAULT_SETTINGS,
  LifetimeStats,
  OPTIMAL_LEARNING_WPM,
  RuntimeMessage,
  SilenceMode,
  TodayJrSettings,
  VideoTelemetry,
} from '../core/types';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import {
  createEmptyLifetimeStats,
  loadLifetimeStats,
  onStatsChanged,
  resetLifetimeStats,
  summarizeStats,
} from '../shared/stats-store';
import {
  describeSilenceMode,
  isOptimalLearningWpm,
  resolveDualSpeedBounds,
  resolveDualThumbZIndices,
  sliderFillPercent,
  SPEED_AXIS_MAX,
  SPEED_AXIS_MIN,
} from '../core/ui-helpers';

let currentSettings: TodayJrSettings = { ...DEFAULT_SETTINGS };
let lifetimeStats: LifetimeStats = createEmptyLifetimeStats();
let lastTelemetry: VideoTelemetry | null = null;
let activeTabId: number | null = null;
let activeChannel: { id: string; name: string } | null = null;
let unsubscribeSettings: (() => void) | null = null;
let unsubscribeStats: (() => void) | null = null;
let telemetryIntervalId: number | null = null;
let quickPollTimer: number | null = null;
let resetConfirmTimer: number | null = null;
const settingsWriter = createSettingsWriter({ throttleMs: 1000 });

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
}

const appRoot = byId<HTMLElement>('appRoot');
const masterStateLabel = byId<HTMLSpanElement>('masterStateLabel');
const enabledToggle = byId<HTMLInputElement>('enabledToggle');

const channelScopeBanner = byId<HTMLDivElement>('channelScopeBanner');
const channelScopeLabel = byId<HTMLSpanElement>('channelScopeLabel');
const scopeUseGlobalBtn = byId<HTMLButtonElement>('scopeUseGlobalBtn');

const noVideoView = byId<HTMLDivElement>('noVideoView');
const liveVideoView = byId<HTMLDivElement>('liveVideoView');
const videoMetaLine = byId<HTMLSpanElement>('videoMetaLine');
const statusBadgeEl = byId<HTMLSpanElement>('statusBadge');
const speakerWpmEl = byId<HTMLSpanElement>('speakerWpmVal');
const appliedRateEl = byId<HTMLSpanElement>('appliedRateVal');
const timeSavedEl = byId<HTMLSpanElement>('timeSavedVal');
const forecastRow = byId<HTMLDivElement>('forecastRow');
const remainingAdjustedVal = byId<HTMLElement>('remainingAdjustedVal');
const remainingDiffVal = byId<HTMLSpanElement>('remainingDiffVal');
const finishTimeVal = byId<HTMLSpanElement>('finishTimeVal');
const manualOverrideBar = byId<HTMLDivElement>('manualOverrideBar');
const resumeAutoBtn = byId<HTMLButtonElement>('resumeAutoBtn');

const wpmStepDown = byId<HTMLButtonElement>('wpmStepDown');
const wpmStepUp = byId<HTMLButtonElement>('wpmStepUp');
const targetWpmNumber = byId<HTMLSpanElement>('targetWpmNumber');
const targetWpmRange = byId<HTMLInputElement>('targetWpmRange');
const optimalBadgeNote = byId<HTMLSpanElement>('optimalBadgeNote');
const resetOptimalWpmBtn = byId<HTMLButtonElement>('resetOptimalWpmBtn');
const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.preset-btn'));

const speedBoundsReadout = byId<HTMLSpanElement>('speedBoundsReadout');
const dualRangeTrack = byId<HTMLDivElement>('dualRangeTrack');
const dualRangeFill = byId<HTMLDivElement>('dualRangeFill');
const minSpeedRange = byId<HTMLInputElement>('minSpeedRange');
const maxSpeedRange = byId<HTMLInputElement>('maxSpeedRange');

const silenceButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-silence]'));
const silenceHintText = byId<HTMLParagraphElement>('silenceHintText');
const boostSpeedRow = byId<HTMLDivElement>('boostSpeedRow');
const silenceBoostRange = byId<HTMLInputElement>('silenceBoostRange');
const silenceBoostReadout = byId<HTMLSpanElement>('silenceBoostReadout');

const autoSkipMusicCheck = byId<HTMLInputElement>('autoSkipMusicCheck');
const showToolbarBadgeCheck = byId<HTMLInputElement>('showToolbarBadgeCheck');
const showPlayerTimeLeftCheck = byId<HTMLInputElement>('showPlayerTimeLeftCheck');
const activeChannelName = byId<HTMLSpanElement>('activeChannelName');
const channelModeControl = byId<HTMLDivElement>('channelModeControl');
const channelModeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-channel-mode]'),
);
const channelHintText = byId<HTMLParagraphElement>('channelHintText');
const statTodayVal = byId<HTMLSpanElement>('statTodayVal');
const statWeekVal = byId<HTMLSpanElement>('statWeekVal');
const statAllTimeVal = byId<HTMLSpanElement>('statAllTimeVal');
const statAllTimeLbl = byId<HTMLSpanElement>('statAllTimeLbl');
const resetStatsBtn = byId<HTMLButtonElement>('resetStatsBtn');
const shortcutToggleWrap = byId<HTMLSpanElement>('shortcutToggleWrap');
const shortcutWpmWrap = byId<HTMLSpanElement>('shortcutWpmWrap');
const customizeShortcutsBtn = byId<HTMLButtonElement>('customizeShortcutsBtn');

function formatStatusLabel(status: ControllerStatus): { label: string; tone: string } {
  switch (status) {
    case 'speaking':
      return { label: 'Speaking', tone: 'active' };
    case 'short_pause':
      return { label: 'Short Pause', tone: 'active' };
    case 'silence_natural':
      return { label: 'Silence 1.0×', tone: 'idle' };
    case 'silence_hold':
      return { label: 'Hold Speed', tone: 'active' };
    case 'silence_boost':
      return { label: 'Skipping Air', tone: 'boost' };
    case 'pre_brake':
      return { label: 'Pre-Braking', tone: 'boost' };
    case 'music_bypass':
      return { label: 'Music 1.0×', tone: 'idle' };
    case 'ad_bypass':
      return { label: 'Ad Bypass', tone: 'idle' };
    case 'manual_override':
      return { label: 'Manual', tone: 'manual' };
    case 'channel_ignored':
      return { label: 'Channel Paused', tone: 'idle' };
    case 'no_captions':
      return { label: 'No Captions', tone: 'idle' };
    case 'disabled':
      return { label: 'Off', tone: 'idle' };
    default:
      return { label: 'Idle', tone: 'idle' };
  }
}

function getDisplayedSettings(): TodayJrSettings {
  return resolveEffectiveSettings(currentSettings, activeChannel?.id);
}

function syncThumbZIndices(displayed: TodayJrSettings): void {
  const { minZ, maxZ } = resolveDualThumbZIndices(displayed.minSpeed, displayed.maxSpeed);
  minSpeedRange.style.zIndex = minZ;
  maxSpeedRange.style.zIndex = maxZ;
}

function renderSettingsUi(): void {
  const channelMode = activeChannel ? getChannelMode(currentSettings, activeChannel.id) : 'global';
  const displayed =
    activeChannel && channelMode === 'custom'
      ? resolveEffectiveSettings(currentSettings, activeChannel.id)
      : currentSettings;

  appRoot.dataset.enabled = currentSettings.enabled ? 'true' : 'false';
  appRoot.dataset.channelOff = channelMode === 'off' ? 'true' : 'false';
  enabledToggle.checked = currentSettings.enabled;
  masterStateLabel.textContent = currentSettings.enabled ? 'On' : 'Off';

  if (activeChannel && channelMode === 'custom') {
    channelScopeBanner.hidden = false;
    channelScopeLabel.textContent = `Editing ${activeChannel.name}`;
  } else {
    channelScopeBanner.hidden = true;
  }

  targetWpmNumber.textContent = String(displayed.targetWpm);
  targetWpmRange.value = String(displayed.targetWpm);
  const wpmFrac = sliderFillPercent(displayed.targetWpm, 100, 360) / 100;
  targetWpmRange.style.setProperty('--fill-frac', String(wpmFrac));

  const atOptimal = isOptimalLearningWpm(displayed.targetWpm);
  optimalBadgeNote.hidden = !atOptimal;
  resetOptimalWpmBtn.hidden = atOptimal;

  for (const btn of presetButtons) {
    const isSelected = Number(btn.dataset.wpm) === displayed.targetWpm;
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  }

  const bounds = resolveDualSpeedBounds('min', displayed.minSpeed, displayed.maxSpeed);
  minSpeedRange.value = String(bounds.minSpeed);
  maxSpeedRange.value = String(bounds.maxSpeed);
  dualRangeFill.style.setProperty('--min-frac', String(bounds.minPct / 100));
  dualRangeFill.style.setProperty('--max-frac', String(bounds.maxPct / 100));
  speedBoundsReadout.textContent = `${bounds.minSpeed.toFixed(2)}× to ${bounds.maxSpeed.toFixed(2)}×`;
  syncThumbZIndices(displayed);

  for (const btn of silenceButtons) {
    const isSelected = btn.dataset.silence === displayed.silenceMode;
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  }

  silenceHintText.textContent = describeSilenceMode(
    displayed.silenceMode,
    displayed.silenceBoostSpeed,
  );

  boostSpeedRow.hidden = displayed.silenceMode !== 'boost';
  silenceBoostRange.value = String(displayed.silenceBoostSpeed);
  silenceBoostReadout.textContent = `${displayed.silenceBoostSpeed.toFixed(2)}×`;
  const boostFrac = sliderFillPercent(displayed.silenceBoostSpeed, 1.25, 4.0) / 100;
  silenceBoostRange.style.setProperty('--fill-frac', String(boostFrac));

  autoSkipMusicCheck.checked = displayed.autoSkipMusic;
  showToolbarBadgeCheck.checked = currentSettings.showToolbarBadge;
  showPlayerTimeLeftCheck.checked = currentSettings.showPlayerTimeLeft;

  if (activeChannel) {
    activeChannelName.hidden = false;
    activeChannelName.textContent = activeChannel.name;
    channelModeControl.hidden = false;
    for (const btn of channelModeButtons) {
      btn.setAttribute('aria-pressed', btn.dataset.channelMode === channelMode ? 'true' : 'false');
    }
    channelHintText.textContent = describeChannelMode(channelMode, activeChannel.name);
  } else {
    activeChannelName.hidden = true;
    channelModeControl.hidden = true;
    channelHintText.textContent = 'Open a YouTube video to customize settings for a channel.';
  }
}

function clearResetConfirmation(): void {
  if (resetConfirmTimer !== null) {
    window.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
  resetStatsBtn.dataset.confirming = 'false';
  resetStatsBtn.textContent = 'Reset';
}

function renderStatsUi(): void {
  const summary = summarizeStats(lifetimeStats, lastTelemetry?.unsavedDeltaSec ?? 0);
  statTodayVal.textContent = formatShortStat(summary.todaySavedSec);
  statWeekVal.textContent = formatShortStat(summary.weekSavedSec);
  statAllTimeVal.textContent = formatShortStat(summary.allTimeSavedSec);
  statAllTimeLbl.title =
    summary.totalVideos > 0 ? `${summary.totalVideos} videos paced` : 'All-time saved';

  const hasData = Math.abs(summary.allTimeSavedSec) >= 1 || summary.totalVideos > 0;
  resetStatsBtn.hidden = !hasData;
  if (!hasData) {
    clearResetConfirmation();
  }
}

function renderTelemetryUi(telemetry: VideoTelemetry | null): void {
  lastTelemetry = telemetry;
  renderStatsUi();

  if (telemetry?.youtubeTheme === 'light' || telemetry?.youtubeTheme === 'dark') {
    document.documentElement.dataset.theme = telemetry.youtubeTheme;
  } else {
    delete document.documentElement.dataset.theme;
  }

  const nextChannel =
    telemetry && telemetry.videoId && telemetry.channelId
      ? { id: telemetry.channelId, name: telemetry.channelName || telemetry.channelId }
      : null;
  const channelChanged =
    nextChannel?.id !== activeChannel?.id || nextChannel?.name !== activeChannel?.name;
  activeChannel = nextChannel;

  if (!telemetry || !telemetry.videoId) {
    noVideoView.hidden = false;
    liveVideoView.hidden = true;
    forecastRow.hidden = true;
    if (channelChanged) renderSettingsUi();
    return;
  }

  noVideoView.hidden = true;
  liveVideoView.hidden = false;

  const channelPrefix = telemetry.channelName ? `${telemetry.channelName} · ` : '';
  videoMetaLine.textContent = `${channelPrefix}${telemetry.title || 'YouTube Video'}`;

  const statusMeta = formatStatusLabel(telemetry.status);
  statusBadgeEl.textContent = statusMeta.label;
  statusBadgeEl.dataset.tone = statusMeta.tone;

  speakerWpmEl.textContent =
    telemetry.speakerWpm !== null
      ? `${telemetry.speakerWpm}`
      : telemetry.averageVideoWpm
        ? `~${telemetry.averageVideoWpm}`
        : '-';
  appliedRateEl.textContent = `${telemetry.appliedRate.toFixed(2)}×`;
  timeSavedEl.textContent = formatCompactSaved(telemetry.timeSavedSec);

  const forecast = telemetry.forecast;
  if (forecast) {
    forecastRow.hidden = false;
    const approx = forecast.isApproximate ? '~' : '';
    remainingAdjustedVal.textContent = `${approx}${formatClockRemaining(forecast.predictedRemainingWallSec)}`;
    const hasDiff = Math.abs(forecast.predictedRemainingSavedSec) >= 1;
    remainingDiffVal.textContent = hasDiff
      ? `(was ${formatClockRemaining(forecast.rawRemainingSec)} · ${formatSavedDeltaLabel(forecast.predictedRemainingSavedSec)})`
      : '';
    finishTimeVal.textContent = `Ends ${formatFinishTime(forecast.predictedRemainingWallSec)}`;
  } else {
    forecastRow.hidden = true;
  }

  manualOverrideBar.hidden = telemetry.status !== 'manual_override';

  if (channelChanged) {
    renderSettingsUi();
  }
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
  renderSettingsUi();
  if (immediate) {
    void settingsWriter.flush();
    scheduleQuickTelemetryRefresh();
  }
}

async function pollActiveTabTelemetry(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.id !== 'number' || !tab.url?.startsWith('https://www.youtube.com/')) {
      activeTabId = null;
      renderTelemetryUi(null);
      return;
    }

    activeTabId = tab.id;
    const msg: RuntimeMessage = { type: 'TJ_GET_TELEMETRY' };
    const response = (await chrome.tabs.sendMessage(tab.id, msg)) as
      { telemetry?: VideoTelemetry; settings?: TodayJrSettings } | undefined;

    if (response?.telemetry) {
      renderTelemetryUi(response.telemetry);
    } else {
      renderTelemetryUi(null);
    }
  } catch {
    renderTelemetryUi(null);
  }
}

function savePacePatch(patch: Partial<ChannelPaceSettings>, immediate = true): void {
  saveSettings(updateScopedPaceSettings(currentSettings, activeChannel?.id, patch), immediate);
}

function wireEventListeners(): void {
  enabledToggle.addEventListener('change', () => {
    saveSettings({ ...currentSettings, enabled: enabledToggle.checked });
  });

  scopeUseGlobalBtn.addEventListener('click', () => {
    if (!activeChannel) return;
    saveSettings(
      setChannelControlMode(currentSettings, activeChannel.id, activeChannel.name, 'global'),
    );
  });

  wpmStepDown.addEventListener('click', () => {
    savePacePatch({ targetWpm: getDisplayedSettings().targetWpm - 5 });
  });

  wpmStepUp.addEventListener('click', () => {
    savePacePatch({ targetWpm: getDisplayedSettings().targetWpm + 5 });
  });

  targetWpmRange.addEventListener('input', () => {
    savePacePatch({ targetWpm: Number(targetWpmRange.value) }, false);
  });
  targetWpmRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  resetOptimalWpmBtn.addEventListener('click', () => {
    savePacePatch({ targetWpm: OPTIMAL_LEARNING_WPM });
  });

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const wpm = Number(btn.dataset.wpm ?? OPTIMAL_LEARNING_WPM);
      savePacePatch({ targetWpm: wpm });
    });
  }

  minSpeedRange.addEventListener('input', () => {
    const displayed = getDisplayedSettings();
    const bounds = resolveDualSpeedBounds('min', Number(minSpeedRange.value), displayed.maxSpeed);
    minSpeedRange.value = String(bounds.minSpeed);
    savePacePatch({ minSpeed: bounds.minSpeed, maxSpeed: bounds.maxSpeed }, false);
  });
  minSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  maxSpeedRange.addEventListener('input', () => {
    const displayed = getDisplayedSettings();
    const bounds = resolveDualSpeedBounds('max', displayed.minSpeed, Number(maxSpeedRange.value));
    maxSpeedRange.value = String(bounds.maxSpeed);
    savePacePatch({ minSpeed: bounds.minSpeed, maxSpeed: bounds.maxSpeed }, false);
  });
  maxSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  dualRangeTrack.addEventListener('click', (event: MouseEvent) => {
    const rect = dualRangeTrack.getBoundingClientRect();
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

  for (const btn of silenceButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.silence as SilenceMode;
      savePacePatch({ silenceMode: mode });
    });
  }

  silenceBoostRange.addEventListener('input', () => {
    savePacePatch({ silenceBoostSpeed: Number(silenceBoostRange.value) }, false);
  });
  silenceBoostRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  autoSkipMusicCheck.addEventListener('change', () => {
    savePacePatch({ autoSkipMusic: autoSkipMusicCheck.checked });
  });

  showToolbarBadgeCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, showToolbarBadge: showToolbarBadgeCheck.checked });
  });

  showPlayerTimeLeftCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, showPlayerTimeLeft: showPlayerTimeLeftCheck.checked });
  });

  resetStatsBtn.addEventListener('click', () => {
    if (resetStatsBtn.dataset.confirming !== 'true') {
      resetStatsBtn.dataset.confirming = 'true';
      resetStatsBtn.textContent = 'Confirm?';
      resetConfirmTimer = window.setTimeout(() => {
        clearResetConfirmation();
      }, 4000);
      return;
    }

    clearResetConfirmation();
    void (async () => {
      try {
        const res = (await chrome.runtime.sendMessage({ type: 'TJ_RESET_STATS' })) as
          { ok?: boolean; stats?: LifetimeStats } | undefined;
        lifetimeStats = res?.stats ?? createEmptyLifetimeStats();
      } catch {
        lifetimeStats = await resetLifetimeStats();
      }
      renderStatsUi();
    })();
  });

  for (const btn of channelModeButtons) {
    btn.addEventListener('click', () => {
      if (!activeChannel) return;
      const mode = btn.dataset.channelMode as ChannelControlMode;
      saveSettings(
        setChannelControlMode(currentSettings, activeChannel.id, activeChannel.name, mode),
      );
    });
  }

  resumeAutoBtn.addEventListener('click', () => {
    if (activeTabId === null) return;
    void (async () => {
      try {
        const msg: RuntimeMessage = { type: 'TJ_CLEAR_MANUAL_OVERRIDE' };
        const res = (await chrome.tabs.sendMessage(activeTabId as number, msg)) as
          { telemetry?: VideoTelemetry } | undefined;
        if (res?.telemetry) renderTelemetryUi(res.telemetry);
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
    renderSettingsUi();
  });

  unsubscribeStats = onStatsChanged((next) => {
    lifetimeStats = next;
    renderStatsUi();
  });

  window.addEventListener('pagehide', () => {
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

  customizeShortcutsBtn.addEventListener('click', () => {
    void (async () => {
      try {
        await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      } catch {
        // Ignore in preview/test environments
      }
    })();
  });
}

function renderShortcutBadge(container: HTMLSpanElement, keys: string, label: string): void {
  const kbd = document.createElement('kbd');
  kbd.textContent = keys || 'Not set';
  const text = document.createTextNode(` ${label}`);
  container.replaceChildren(kbd, text);
}

async function syncCommandShortcuts(): Promise<void> {
  try {
    const commands = await chrome.commands?.getAll?.();
    if (!Array.isArray(commands) || commands.length === 0) return;

    const toggleCmd = commands.find((c) => c.name === 'toggle-enabled');
    const incCmd = commands.find((c) => c.name === 'increase-wpm');
    const decCmd = commands.find((c) => c.name === 'decrease-wpm');

    if (toggleCmd) {
      renderShortcutBadge(shortcutToggleWrap, toggleCmd.shortcut ?? '', 'Toggle');
    }

    const incKey = incCmd?.shortcut ?? '';
    const decKey = decCmd?.shortcut ?? '';
    const combinedWpm = incKey && decKey ? `${incKey} / ${decKey}` : incKey || decKey || '';
    renderShortcutBadge(shortcutWpmWrap, combinedWpm, '±10 wpm');
  } catch {
    // Keep fallback labels if commands API is unavailable
  }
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

  renderSettingsUi();
  renderStatsUi();
  wireEventListeners();
  void syncCommandShortcuts();
  await pollActiveTabTelemetry();
  telemetryIntervalId = window.setInterval(() => {
    void pollActiveTabTelemetry();
  }, 500);
}

void initPopup();
