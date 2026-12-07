import {
  describeChannelMode,
  findCategoryRule,
  getChannelMode,
  resolveEffectiveSettings,
} from '../core/channel-settings';
import {
  formatClockRemaining,
  formatCompactSaved,
  formatFinishTime,
  formatSavedDeltaLabel,
  formatShortStat,
} from '../core/time-format';
import { ControllerStatus, LifetimeStats, TodayJrSettings, VideoTelemetry } from '../core/types';
import {
  describeSilenceMode,
  isOptimalLearningWpm,
  resolveDualSpeedBounds,
  resolveDualThumbZIndices,
  sliderFillPercent,
} from '../core/ui-helpers';
import { SiteOriginInfo } from '../shared/site-permissions';
import { summarizeStats } from '../shared/stats-store';
import { PopupElements } from './dom';

export interface ActiveSiteContext extends SiteOriginInfo {
  tabId: number;
  permissionGranted: boolean;
}

export interface ScopeTarget {
  id: string;
  name: string;
}

export function formatStatusLabel(status: ControllerStatus): { label: string; tone: string } {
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
    case 'slow_recap':
      return { label: 'Slow Recap', tone: 'manual' };
    case 'manual_override':
      return { label: 'Manual', tone: 'manual' };
    case 'channel_ignored':
      return { label: 'Channel Paused', tone: 'idle' };
    case 'category_ignored':
      return { label: 'Category Paused', tone: 'idle' };
    case 'no_captions':
      return { label: 'No Captions', tone: 'idle' };
    case 'disabled':
      return { label: 'Off', tone: 'idle' };
    default:
      return { label: 'Idle', tone: 'idle' };
  }
}

export function clearResetConfirmationUi(resetStatsBtn: HTMLButtonElement): void {
  resetStatsBtn.dataset.confirming = 'false';
  resetStatsBtn.textContent = 'Reset';
}

export function renderSettingsView(
  els: PopupElements,
  currentSettings: TodayJrSettings,
  activeChannel: ScopeTarget | null,
  activeSiteContext: ActiveSiteContext | null,
  activeCategory?: string | null,
): void {
  const channelMode = activeChannel ? getChannelMode(currentSettings, activeChannel.id) : 'global';
  const catRule =
    channelMode === 'global' ? findCategoryRule(currentSettings, activeCategory) : null;
  const isCustomCategory = catRule?.mode === 'custom';
  const displayed =
    (activeChannel && channelMode === 'custom') || isCustomCategory
      ? resolveEffectiveSettings(currentSettings, activeChannel?.id, activeCategory)
      : currentSettings;

  els.appRoot.dataset.enabled = currentSettings.enabled ? 'true' : 'false';
  els.appRoot.dataset.channelOff = channelMode === 'off' ? 'true' : 'false';
  els.enabledToggle.checked = currentSettings.enabled;
  els.masterStateLabel.textContent = currentSettings.enabled ? 'On' : 'Off';

  if (activeChannel && channelMode === 'custom') {
    els.channelScopeBanner.hidden = false;
    els.channelScopeLabel.textContent = `Editing ${activeChannel.name}`;
  } else if (isCustomCategory && catRule) {
    els.channelScopeBanner.hidden = false;
    els.channelScopeLabel.textContent = `Editing ${catRule.category} category`;
  } else {
    els.channelScopeBanner.hidden = true;
  }

  els.targetWpmNumber.textContent = String(displayed.targetWpm);
  els.targetWpmRange.value = String(displayed.targetWpm);
  const wpmFrac = sliderFillPercent(displayed.targetWpm, 100, 360) / 100;
  els.targetWpmRange.style.setProperty('--fill-frac', String(wpmFrac));

  const atOptimal = isOptimalLearningWpm(displayed.targetWpm);
  els.optimalBadgeNote.hidden = !atOptimal;
  els.resetOptimalWpmBtn.hidden = atOptimal;

  for (const btn of els.presetButtons) {
    const isSelected = Number(btn.dataset.wpm) === displayed.targetWpm;
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  }

  const bounds = resolveDualSpeedBounds('min', displayed.minSpeed, displayed.maxSpeed);
  els.minSpeedRange.value = String(bounds.minSpeed);
  els.maxSpeedRange.value = String(bounds.maxSpeed);
  els.dualRangeFill.style.setProperty('--min-frac', String(bounds.minPct / 100));
  els.dualRangeFill.style.setProperty('--max-frac', String(bounds.maxPct / 100));
  els.speedBoundsReadout.textContent = `${bounds.minSpeed.toFixed(2)}× to ${bounds.maxSpeed.toFixed(2)}×`;

  const { minZ, maxZ } = resolveDualThumbZIndices(displayed.minSpeed, displayed.maxSpeed);
  els.minSpeedRange.style.zIndex = minZ;
  els.maxSpeedRange.style.zIndex = maxZ;

  for (const btn of els.silenceButtons) {
    const isSelected = btn.dataset.silence === displayed.silenceMode;
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  }

  els.silenceHintText.textContent = describeSilenceMode(
    displayed.silenceMode,
    displayed.silenceBoostSpeed,
  );

  els.boostSpeedRow.hidden = displayed.silenceMode !== 'boost';
  els.silenceBoostRange.value = String(displayed.silenceBoostSpeed);
  els.silenceBoostReadout.textContent = `${displayed.silenceBoostSpeed.toFixed(2)}×`;
  const boostFrac = sliderFillPercent(displayed.silenceBoostSpeed, 1.25, 4.0) / 100;
  els.silenceBoostRange.style.setProperty('--fill-frac', String(boostFrac));

  els.autoSkipMusicCheck.checked = displayed.autoSkipMusic;
  els.showToolbarBadgeCheck.checked = currentSettings.showToolbarBadge;
  els.showPlayerTimeLeftCheck.checked = currentSettings.showPlayerTimeLeft;
  els.showGenericFloatingBadgeCheck.checked = currentSettings.showGenericFloatingBadge;

  const isGenericSiteScope = Boolean(activeSiteContext?.permissionGranted);
  els.scopeSectionTitle.textContent = isGenericSiteScope ? 'Site Controls' : 'Channel Controls';
  els.scopeCustomBtn.textContent = isGenericSiteScope ? 'This Site' : 'This Channel';
  els.revokeSiteBtn.hidden = !isGenericSiteScope;

  if (activeChannel) {
    els.activeChannelName.hidden = false;
    els.activeChannelName.textContent = activeChannel.name;
    els.channelModeControl.hidden = false;
    for (const btn of els.channelModeButtons) {
      btn.setAttribute('aria-pressed', btn.dataset.channelMode === channelMode ? 'true' : 'false');
    }
    els.channelHintText.textContent = describeChannelMode(channelMode, activeChannel.name);
  } else {
    els.activeChannelName.hidden = true;
    els.channelModeControl.hidden = true;
    els.channelHintText.textContent = isGenericSiteScope
      ? 'Customize Today Jr! settings for this website.'
      : 'Open a YouTube or enabled HTML5 video to customize per-channel or per-site rules.';
  }
}

export function renderStatsView(
  els: PopupElements,
  lifetimeStats: LifetimeStats,
  unsavedDeltaSec: number,
  onClearResetConfirmation: () => void,
): void {
  const summary = summarizeStats(lifetimeStats, unsavedDeltaSec);
  els.statTodayVal.textContent = formatShortStat(summary.todaySavedSec);
  els.statWeekVal.textContent = formatShortStat(summary.weekSavedSec);
  els.statAllTimeVal.textContent = formatShortStat(summary.allTimeSavedSec);
  els.statAllTimeLbl.title =
    summary.totalVideos > 0 ? `${summary.totalVideos} videos paced` : 'All-time saved';

  const hasData = Math.abs(summary.allTimeSavedSec) >= 1 || summary.totalVideos > 0;
  els.resetStatsBtn.hidden = !hasData;
  if (!hasData) {
    onClearResetConfirmation();
  }
}

export function renderTelemetryView(
  els: PopupElements,
  params: {
    telemetry: VideoTelemetry | null;
    emptyMessage: string;
    currentSettings: TodayJrSettings;
    lifetimeStats: LifetimeStats;
    prevChannel: ScopeTarget | null;
    activeSiteContext: ActiveSiteContext | null;
    onClearResetConfirmation: () => void;
  },
): ScopeTarget | null {
  const {
    telemetry,
    emptyMessage,
    currentSettings,
    lifetimeStats,
    prevChannel,
    activeSiteContext,
  } = params;

  renderStatsView(
    els,
    lifetimeStats,
    telemetry?.unsavedDeltaSec ?? 0,
    params.onClearResetConfirmation,
  );

  if (telemetry?.youtubeTheme === 'light' || telemetry?.youtubeTheme === 'dark') {
    document.documentElement.dataset.theme = telemetry.youtubeTheme;
  } else {
    delete document.documentElement.dataset.theme;
  }

  let nextChannel: ScopeTarget | null = null;
  if (telemetry && telemetry.videoId && telemetry.channelId) {
    nextChannel = { id: telemetry.channelId, name: telemetry.channelName || telemetry.channelId };
  } else if (activeSiteContext?.permissionGranted) {
    nextChannel = { id: activeSiteContext.siteKey, name: activeSiteContext.hostname };
  }

  const channelChanged =
    nextChannel?.id !== prevChannel?.id || nextChannel?.name !== prevChannel?.name;

  if (activeSiteContext && !activeSiteContext.permissionGranted) {
    els.siteOptInView.hidden = false;
    els.siteOptInTitle.textContent = `Enable on ${activeSiteContext.hostname}`;
    els.noVideoView.hidden = true;
    els.liveVideoView.hidden = true;
    els.forecastRow.hidden = true;
    renderSettingsView(els, currentSettings, null, activeSiteContext);
    return null;
  }

  els.siteOptInView.hidden = true;

  if (!telemetry || !telemetry.videoId) {
    els.noVideoText.textContent = emptyMessage;
    els.noVideoView.hidden = false;
    els.liveVideoView.hidden = true;
    els.forecastRow.hidden = true;
    if (channelChanged || activeSiteContext?.permissionGranted) {
      renderSettingsView(els, currentSettings, nextChannel, activeSiteContext);
    }
    return nextChannel;
  }

  els.noVideoView.hidden = true;
  els.liveVideoView.hidden = false;

  const channelPrefix = telemetry.channelName ? `${telemetry.channelName} · ` : '';
  const defaultTitle = telemetry.sourceKind === 'generic' ? 'HTML5 Video' : 'YouTube Video';
  els.videoMetaLine.textContent = `${channelPrefix}${telemetry.title || defaultTitle}`;

  const statusMeta = formatStatusLabel(telemetry.status);
  if (telemetry.status === 'speaking' && telemetry.pacingCue === 'dense') {
    els.statusBadgeEl.textContent = 'Speaking · Dense';
    els.statusBadgeEl.dataset.tone = 'active';
    els.statusBadgeEl.title = 'Gently eased ahead of dense numbers, acronyms, or technical terms';
  } else if (telemetry.status === 'speaking' && telemetry.pacingCue === 'filler') {
    els.statusBadgeEl.textContent = 'Speaking · Filler';
    els.statusBadgeEl.dataset.tone = 'boost';
    els.statusBadgeEl.title = 'Gliding slightly faster through hesitation fillers';
  } else {
    els.statusBadgeEl.textContent = statusMeta.label;
    els.statusBadgeEl.dataset.tone = statusMeta.tone;
    els.statusBadgeEl.title = '';
  }

  els.speakerWpmEl.textContent =
    telemetry.speakerWpm !== null
      ? `${telemetry.speakerWpm}`
      : telemetry.averageVideoWpm
        ? `~${telemetry.averageVideoWpm}`
        : '-';
  els.appliedRateEl.textContent = `${telemetry.appliedRate.toFixed(2)}×`;
  els.timeSavedEl.textContent = formatCompactSaved(telemetry.timeSavedSec);

  const forecast = telemetry.forecast;
  if (forecast) {
    els.forecastRow.hidden = false;
    const approx = forecast.isApproximate ? '~' : '';
    els.remainingAdjustedVal.textContent = `${approx}${formatClockRemaining(forecast.predictedRemainingWallSec)}`;
    const hasDiff = Math.abs(forecast.predictedRemainingSavedSec) >= 1;
    els.remainingDiffVal.textContent = hasDiff
      ? `(was ${formatClockRemaining(forecast.rawRemainingSec)} · ${formatSavedDeltaLabel(forecast.predictedRemainingSavedSec)})`
      : '';
    els.finishTimeVal.textContent = `Ends ${formatFinishTime(forecast.predictedRemainingWallSec)}`;
  } else {
    els.forecastRow.hidden = true;
  }

  els.manualOverrideBar.hidden = telemetry.status !== 'manual_override';

  if (channelChanged || telemetry.category) {
    renderSettingsView(els, currentSettings, nextChannel, activeSiteContext, telemetry.category);
  }
  if (
    nextChannel &&
    getChannelMode(currentSettings, nextChannel.id) === 'global' &&
    telemetry.category &&
    telemetry.activeCategoryRuleMode
  ) {
    els.channelHintText.textContent =
      telemetry.activeCategoryRuleMode === 'off'
        ? `Paused by ${telemetry.category} category rule. Choose This Channel to override.`
        : `Using ${telemetry.category} category pace (${telemetry.targetWpm} wpm).`;
  }
  return nextChannel;
}

export function renderShortcutBadge(container: HTMLSpanElement, keys: string, label: string): void {
  const kbd = document.createElement('kbd');
  kbd.textContent = keys || 'Not set';
  const text = document.createTextNode(` ${label}`);
  container.replaceChildren(kbd, text);
}
