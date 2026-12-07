import {
  findCategoryRule,
  removeCategoryRule,
  setCategoryRule,
  setChannelControlMode,
  updateScopedPaceSettings,
} from '../core/channel-settings';
import { createSettingsBackup, parseSettingsBackup } from '../core/settings-backup';
import {
  DEFAULT_SETTINGS,
  PaceResponsiveness,
  RuntimeMessage,
  TodayJrSettings,
} from '../core/types';
import { getExt, openShortcutSettings, requestOriginPermission } from '../shared/browser-api';
import { createSettingsWriter, loadSettings, onSettingsChanged } from '../shared/settings-store';
import { getGrantedGenericOrigins, normalizeUserSiteInput } from '../shared/site-permissions';
import { getOptionsElements } from './dom';
import {
  BackupStatusState,
  renderAdvancedControls,
  renderBackupStatus,
  renderCategoryRulesSection,
  renderPendingImportSites,
  renderRulesList,
  renderSitesList,
  RuleFilter,
} from './render';

const els = getOptionsElements();
const settingsWriter = createSettingsWriter({ throttleMs: 600 });

let currentSettings: TodayJrSettings = { ...DEFAULT_SETTINGS };
let grantedOrigins: string[] = [];
let pendingImportOrigins: string[] = [];
let activeRuleFilter: RuleFilter = 'all';
let ruleSearchQuery = '';
let resetConfirmTimer: number | null = null;
let unsubscribeSettings: (() => void) | null = null;

function clearResetConfirmation(): void {
  if (resetConfirmTimer !== null) {
    window.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
  els.resetAllSettingsBtn.dataset.confirming = 'false';
  els.resetAllSettingsBtn.textContent = 'Reset All Settings';
}

function setAddSiteError(message: string | null): void {
  if (!message) {
    els.addSiteError.hidden = true;
    els.addSiteError.textContent = '';
    return;
  }
  els.addSiteError.hidden = false;
  els.addSiteError.textContent = message;
}

function setBackupStatus(status: BackupStatusState | null): void {
  renderBackupStatus(els, status);
}

function renderRules(): void {
  renderRulesList(els, currentSettings, activeRuleFilter, ruleSearchQuery, {
    onAdjustWpm: (id, delta) => {
      const existing = currentSettings.channelOverrides.find((ch) => ch.id === id);
      if (!existing) return;
      saveSettings(
        updateScopedPaceSettings(currentSettings, id, {
          targetWpm: existing.targetWpm + delta,
        }),
      );
    },
    onToggleMode: (id, name, nextMode) => {
      saveSettings(setChannelControlMode(currentSettings, id, name, nextMode));
    },
    onRemoveRule: (id, name) => {
      saveSettings(setChannelControlMode(currentSettings, id, name, 'global'));
    },
  });
}

function renderSites(): void {
  const grantedSet = new Set(grantedOrigins);
  pendingImportOrigins = pendingImportOrigins.filter((origin) => !grantedSet.has(origin));
  renderSitesList(els, grantedOrigins, (originPattern) => {
    void revokeGrantedSite(originPattern);
  });
  renderPendingImportSites(els, pendingImportOrigins);
}

function renderCategoryRules(): void {
  renderCategoryRulesSection(els, currentSettings, {
    onAdjustCategoryWpm: (category, deltaWpm) => {
      const existing = findCategoryRule(currentSettings, category);
      if (!existing || existing.mode !== 'custom') return;
      saveSettings(
        setCategoryRule(
          currentSettings,
          category,
          'custom',
          (existing.targetWpm ?? currentSettings.targetWpm) + deltaWpm,
        ),
      );
    },
    onToggleCategoryMode: (category, nextMode) => {
      saveSettings(setCategoryRule(currentSettings, category, nextMode, currentSettings.targetWpm));
    },
    onRemoveCategoryRule: (category) => {
      saveSettings(removeCategoryRule(currentSettings, category));
    },
  });
}

function renderAll(): void {
  renderAdvancedControls(els, currentSettings);
  renderCategoryRules();
  renderRules();
  renderSites();
}

function saveSettings(next: TodayJrSettings, immediate = true): void {
  currentSettings = settingsWriter.save(next);
  renderAdvancedControls(els, currentSettings);
  renderCategoryRules();
  renderRules();
  if (immediate) {
    void settingsWriter.flush();
  }
}

async function refreshGrantedSites(): Promise<void> {
  grantedOrigins = await getGrantedGenericOrigins();
  renderSites();
}

async function revokeGrantedSite(originPattern: string): Promise<void> {
  try {
    await getExt().runtime.sendMessage({
      type: 'TJ_REVOKE_SITE',
      originPattern,
    } satisfies RuntimeMessage);
  } catch {
    // Fallback if worker not awake yet
  }
  await refreshGrantedSites();
}

function handleExportSettings(): void {
  let version = '1.2.0';
  try {
    version = getExt().runtime.getManifest?.().version ?? version;
  } catch {
    // Keep fallback version
  }
  const envelope = createSettingsBackup(currentSettings, grantedOrigins, version);
  const json = JSON.stringify(envelope, null, 2) + '\n';
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const datePart = new Date().toISOString().slice(0, 10);

  const link = document.createElement('a');
  link.href = url;
  link.download = `today-jr-settings-${datePart}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  const ruleCount =
    envelope.settings.channelOverrides.length + envelope.settings.ignoredChannels.length;
  setBackupStatus({
    tone: 'success',
    message: `Exported global settings, ${ruleCount} rule${ruleCount === 1 ? '' : 's'}, and ${envelope.enabledSiteOrigins.length} site${envelope.enabledSiteOrigins.length === 1 ? '' : 's'}.`,
  });
}

async function handleImportFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const parsed = parseSettingsBackup(text);
    if (!parsed.ok) {
      setBackupStatus({ tone: 'error', message: parsed.error });
      return;
    }

    currentSettings = settingsWriter.save(parsed.settings);
    await settingsWriter.flush();

    grantedOrigins = await getGrantedGenericOrigins();
    const grantedSet = new Set(grantedOrigins);
    pendingImportOrigins = parsed.enabledSiteOrigins.filter((origin) => !grantedSet.has(origin));

    renderAll();

    const totalRules = parsed.summary.customRules + parsed.summary.pausedRules;
    const catCount = parsed.summary.categoryRules;
    const baseMsg = `Imported settings (${parsed.summary.customRules} custom, ${parsed.summary.pausedRules} paused ${totalRules === 1 ? 'rule' : 'rules'}, ${catCount} category ${catCount === 1 ? 'rule' : 'rules'}).`;
    setBackupStatus({
      tone: 'success',
      message:
        pendingImportOrigins.length > 0
          ? `${baseMsg} Click Grant Access above to re-enable ${pendingImportOrigins.length} website${pendingImportOrigins.length === 1 ? '' : 's'}.`
          : baseMsg,
    });
  } catch {
    setBackupStatus({ tone: 'error', message: 'Could not read the selected file.' });
  }
}

function wireEventListeners(): void {
  els.shortcutsBtn.addEventListener('click', () => {
    void openShortcutSettings().catch(() => {});
  });

  els.welcomeBtn.addEventListener('click', () => {
    try {
      const url = getExt().runtime.getURL('welcome/welcome.html');
      void getExt().tabs.create({ url });
    } catch {
      // Ignore outside extension context
    }
  });

  els.fallbackSpeedRange.addEventListener('input', () => {
    saveSettings(
      { ...currentSettings, fallbackSpeed: Number(els.fallbackSpeedRange.value) },
      false,
    );
  });
  els.fallbackSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.resetFallbackBtn.addEventListener('click', () => {
    saveSettings({ ...currentSettings, fallbackSpeed: 1.0 });
  });

  for (const btn of els.responsivenessButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.responsiveness as PaceResponsiveness | undefined;
      if (!mode) return;
      saveSettings({ ...currentSettings, responsiveness: mode });
    });
  }

  els.rewindOnResumeCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, rewindOnResume: els.rewindOnResumeCheck.checked });
  });

  els.discountFillersCheck.addEventListener('change', () => {
    saveSettings({ ...currentSettings, discountFillers: els.discountFillersCheck.checked });
  });

  els.easeTechnicalDensityCheck.addEventListener('change', () => {
    saveSettings({
      ...currentSettings,
      easeTechnicalDensity: els.easeTechnicalDensityCheck.checked,
    });
  });

  els.recapBackRange.addEventListener('input', () => {
    saveSettings({ ...currentSettings, recapBackSec: Number(els.recapBackRange.value) }, false);
  });
  els.recapBackRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  els.recapSpeedRange.addEventListener('input', () => {
    saveSettings({ ...currentSettings, recapSpeed: Number(els.recapSpeedRange.value) }, false);
  });
  els.recapSpeedRange.addEventListener('change', () => {
    void settingsWriter.flush();
  });

  for (const btn of els.categoryPresetButtons) {
    btn.addEventListener('click', () => {
      const category = btn.dataset.catPreset;
      const mode = btn.dataset.catMode === 'custom' ? 'custom' : 'off';
      if (!category) return;
      const wpm = Number(btn.dataset.catWpm ?? currentSettings.targetWpm);
      saveSettings(setCategoryRule(currentSettings, category, mode, wpm));
    });
  }

  els.categoryModeSelect.addEventListener('change', () => {
    els.categoryWpmInput.hidden = els.categoryModeSelect.value !== 'custom';
  });

  els.addCategoryRuleForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const category = els.categorySelect.value.trim();
    if (!category) return;
    const mode = els.categoryModeSelect.value === 'custom' ? 'custom' : 'off';
    const wpmVal = Number(els.categoryWpmInput.value);
    const targetWpm = Number.isFinite(wpmVal) && wpmVal >= 80 ? wpmVal : currentSettings.targetWpm;
    saveSettings(setCategoryRule(currentSettings, category, mode, targetWpm));
  });

  els.rulesSearchInput.addEventListener('input', () => {
    ruleSearchQuery = els.rulesSearchInput.value;
    renderRules();
  });

  for (const btn of els.ruleFilterButtons) {
    btn.addEventListener('click', () => {
      const nextFilter = btn.dataset.ruleFilter as RuleFilter | undefined;
      if (!nextFilter) return;
      activeRuleFilter = nextFilter;
      renderRules();
    });
  }

  els.addSiteForm.addEventListener('submit', (event) => {
    event.preventDefault();
    setAddSiteError(null);
    const info = normalizeUserSiteInput(els.addSiteInput.value);
    if (!info) {
      setAddSiteError(
        'Enter a valid website domain or URL (for example coursera.org or https://vimeo.com).',
      );
      return;
    }

    // Call permissions.request synchronously inside the submit gesture
    const reqPromise = requestOriginPermission(info.originPattern);
    void (async () => {
      const granted = await reqPromise;
      if (!granted) {
        setAddSiteError(`Permission was not granted for ${info.hostname}.`);
        return;
      }
      els.addSiteInput.value = '';
      try {
        await getExt().runtime.sendMessage({
          type: 'TJ_SYNC_SITE_SCRIPTS',
          originPattern: info.originPattern,
        } satisfies RuntimeMessage);
      } catch {
        // Ignore if worker inactive
      }
      await refreshGrantedSites();
    })();
  });

  els.grantImportedSitesBtn.addEventListener('click', () => {
    if (pendingImportOrigins.length === 0) return;
    const origins = [...pendingImportOrigins];
    const reqFn = getExt().permissions?.request;
    if (typeof reqFn !== 'function') return;

    // Request synchronously inside click gesture
    const reqPromise = reqFn({ origins });
    void (async () => {
      try {
        const granted = await reqPromise;
        if (granted) {
          for (const originPattern of origins) {
            try {
              await getExt().runtime.sendMessage({
                type: 'TJ_SYNC_SITE_SCRIPTS',
                originPattern,
              } satisfies RuntimeMessage);
            } catch {
              // Ignore if worker inactive
            }
          }
        }
      } catch {
        // Ignore denied/cancelled prompt
      }
      await refreshGrantedSites();
    })();
  });

  els.exportSettingsBtn.addEventListener('click', handleExportSettings);

  els.importSettingsBtn.addEventListener('click', () => {
    els.importFileInput.value = '';
    els.importFileInput.click();
  });

  els.importFileInput.addEventListener('change', () => {
    const file = els.importFileInput.files?.[0];
    if (!file) return;
    void handleImportFile(file);
  });

  els.resetAllSettingsBtn.addEventListener('click', () => {
    if (els.resetAllSettingsBtn.dataset.confirming !== 'true') {
      els.resetAllSettingsBtn.dataset.confirming = 'true';
      els.resetAllSettingsBtn.textContent = 'Confirm Reset?';
      resetConfirmTimer = window.setTimeout(() => {
        clearResetConfirmation();
      }, 4000);
      return;
    }

    clearResetConfirmation();
    saveSettings({ ...DEFAULT_SETTINGS }, true);
    setBackupStatus({
      tone: 'success',
      message: 'All global settings and channel rules have been reset to defaults.',
    });
  });

  unsubscribeSettings = onSettingsChanged((merged) => {
    if (settingsWriter.hasPending() || settingsWriter.matchesLastWritten(merged)) {
      return;
    }
    settingsWriter.syncObserved(merged);
    currentSettings = merged;
    renderAdvancedControls(els, currentSettings);
    renderCategoryRules();
    renderRules();
  });

  const ext = getExt();
  const handlePermChange = () => {
    void refreshGrantedSites();
  };
  ext.permissions?.onAdded?.addListener(handlePermChange);
  ext.permissions?.onRemoved?.addListener(handlePermChange);

  window.addEventListener('pagehide', () => {
    void settingsWriter.flush();
    clearResetConfirmation();
    unsubscribeSettings?.();
    unsubscribeSettings = null;
    ext.permissions?.onAdded?.removeListener?.(handlePermChange);
    ext.permissions?.onRemoved?.removeListener?.(handlePermChange);
  });
}

async function initOptions(): Promise<void> {
  try {
    const version = getExt().runtime.getManifest?.().version;
    if (version) {
      els.versionBadge.textContent = `v${version}`;
    }
  } catch {
    // Keep default badge
  }

  try {
    const [loadedSettings, sites] = await Promise.all([loadSettings(), getGrantedGenericOrigins()]);
    currentSettings = loadedSettings;
    grantedOrigins = sites;
    settingsWriter.syncObserved(currentSettings);
  } catch {
    currentSettings = { ...DEFAULT_SETTINGS };
    grantedOrigins = [];
  }

  renderAll();
  wireEventListeners();
}

void initOptions();
