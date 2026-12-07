import {
  ChannelOverride,
  SETTING_BOUNDS,
  TodayJrSettings,
  YOUTUBE_CATEGORIES,
} from '../core/types';
import { describeResponsiveness, sliderFillPercent } from '../core/ui-helpers';
import { OptionsElements } from './dom';

export type RuleFilter = 'all' | 'custom' | 'paused';

export interface RuleListHandlers {
  onAdjustWpm: (id: string, deltaWpm: number) => void;
  onToggleMode: (id: string, name: string, nextMode: 'custom' | 'off') => void;
  onRemoveRule: (id: string, name: string) => void;
}

export interface CategoryRuleHandlers {
  onAdjustCategoryWpm: (category: string, deltaWpm: number) => void;
  onToggleCategoryMode: (category: string, nextMode: 'custom' | 'off') => void;
  onRemoveCategoryRule: (category: string) => void;
}

export interface BackupStatusState {
  tone: 'success' | 'error';
  message: string;
}

interface RuleRowItem {
  id: string;
  name: string;
  kind: 'custom' | 'paused';
  scope: 'youtube' | 'site';
  updatedAt: number;
  override?: ChannelOverride;
}

function createActionButton(
  text: string,
  className: string,
  ariaLabel: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  btn.setAttribute('aria-label', ariaLabel);
  btn.addEventListener('click', onClick);
  return btn;
}

export function renderAdvancedControls(els: OptionsElements, settings: TodayJrSettings): void {
  const fb = settings.fallbackSpeed;
  els.fallbackSpeedRange.min = String(SETTING_BOUNDS.fallbackSpeed.min);
  els.fallbackSpeedRange.max = String(SETTING_BOUNDS.fallbackSpeed.max);
  els.fallbackSpeedRange.value = String(fb);
  els.fallbackSpeedReadout.textContent = `${fb.toFixed(2)}×`;
  const fbFrac =
    sliderFillPercent(fb, SETTING_BOUNDS.fallbackSpeed.min, SETTING_BOUNDS.fallbackSpeed.max) / 100;
  els.fallbackSpeedRange.style.setProperty('--fill-frac', String(fbFrac));
  els.resetFallbackBtn.hidden = Math.abs(fb - 1.0) < 0.01;

  for (const btn of els.responsivenessButtons) {
    btn.setAttribute(
      'aria-pressed',
      btn.dataset.responsiveness === settings.responsiveness ? 'true' : 'false',
    );
  }
  els.responsivenessHint.textContent = describeResponsiveness(settings.responsiveness);
  els.rewindOnResumeCheck.checked = settings.rewindOnResume;
  els.discountFillersCheck.checked = settings.discountFillers;
  els.easeTechnicalDensityCheck.checked = settings.easeTechnicalDensity;

  els.recapBackRange.value = String(settings.recapBackSec);
  els.recapBackReadout.textContent = `${settings.recapBackSec}s`;
  els.recapBackRange.style.setProperty(
    '--fill-frac',
    String(sliderFillPercent(settings.recapBackSec, 2, 15) / 100),
  );

  els.recapSpeedRange.value = String(settings.recapSpeed);
  els.recapSpeedReadout.textContent = `${settings.recapSpeed.toFixed(2)}×`;
  els.recapSpeedRange.style.setProperty(
    '--fill-frac',
    String(sliderFillPercent(settings.recapSpeed, 0.5, 1.25) / 100),
  );
}

export function renderCategoryRulesSection(
  els: OptionsElements,
  settings: TodayJrSettings,
  handlers: CategoryRuleHandlers,
): void {
  const rules = [...settings.categoryRules].sort((a, b) => a.category.localeCompare(b.category));
  const activeSet = new Set(rules.map((r) => r.category.toLowerCase()));
  els.categoryRulesCountBadge.textContent = String(rules.length);

  let visiblePresetChips = 0;
  for (const btn of els.categoryPresetButtons) {
    const cat = (btn.dataset.catPreset ?? '').trim().toLowerCase();
    const alreadyExists = activeSet.has(cat);
    btn.hidden = alreadyExists;
    if (!alreadyExists) visiblePresetChips += 1;
  }
  els.categoryQuickPresets.hidden = visiblePresetChips === 0;

  const availableCategories = YOUTUBE_CATEGORIES.filter(
    (category) => !activeSet.has(category.toLowerCase()),
  );
  const prevSelection = els.categorySelect.value;
  const optionNodes = availableCategories.map((category) => {
    const opt = document.createElement('option');
    opt.value = category;
    opt.textContent = category;
    return opt;
  });
  els.categorySelect.replaceChildren(...optionNodes);
  if (availableCategories.length === 0) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = 'All categories configured';
    els.categorySelect.replaceChildren(emptyOpt);
    els.categorySelect.disabled = true;
    els.addCategoryRuleBtn.disabled = true;
  } else {
    els.categorySelect.disabled = false;
    els.addCategoryRuleBtn.disabled = false;
    if (availableCategories.some((c) => c === prevSelection)) {
      els.categorySelect.value = prevSelection;
    }
  }

  if (rules.length === 0) {
    els.categoryRulesList.replaceChildren();
    els.categoryRulesEmptyState.hidden = false;
    return;
  }

  els.categoryRulesEmptyState.hidden = true;
  const rows: HTMLLIElement[] = [];

  for (const rule of rules) {
    const li = document.createElement('li');
    li.className = 'list-row';
    li.dataset.categoryRule = rule.category;

    const info = document.createElement('div');
    info.className = 'row-info';

    const titleLine = document.createElement('div');
    titleLine.className = 'row-title-line';

    const nameEl = document.createElement('span');
    nameEl.className = 'row-name';
    nameEl.textContent = rule.category;

    const badge = document.createElement('span');
    badge.className = 'rule-badge';
    badge.dataset.kind = rule.mode === 'custom' ? 'custom' : 'paused';
    badge.textContent = rule.mode === 'custom' ? 'Custom WPM' : 'Paused';

    titleLine.append(nameEl, badge);

    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent =
      rule.mode === 'custom'
        ? `Applies ${rule.targetWpm ?? settings.targetWpm} wpm when channel uses Global mode`
        : 'Pauses Today Jr! at 1.00× when channel uses Global mode';

    info.append(titleLine, meta);

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    if (rule.mode === 'custom') {
      actions.append(
        createActionButton('-5 wpm', 'btn-step', `Decrease WPM for ${rule.category} by 5`, () => {
          handlers.onAdjustCategoryWpm(rule.category, -5);
        }),
        createActionButton('+5 wpm', 'btn-step', `Increase WPM for ${rule.category} by 5`, () => {
          handlers.onAdjustCategoryWpm(rule.category, 5);
        }),
        createActionButton(
          'Pause',
          'btn-secondary btn-sm',
          `Pause ${rule.category} videos at 1.0x`,
          () => {
            handlers.onToggleCategoryMode(rule.category, 'off');
          },
        ),
      );
    } else {
      actions.append(
        createActionButton(
          'Custom WPM',
          'btn-secondary btn-sm',
          `Assign custom WPM for ${rule.category}`,
          () => {
            handlers.onToggleCategoryMode(rule.category, 'custom');
          },
        ),
      );
    }

    actions.append(
      createActionButton(
        'Remove',
        'btn-secondary btn-sm',
        `Remove category rule for ${rule.category}`,
        () => {
          handlers.onRemoveCategoryRule(rule.category);
        },
      ),
    );

    li.append(info, actions);
    rows.push(li);
  }

  els.categoryRulesList.replaceChildren(...rows);
}

export function renderRulesList(
  els: OptionsElements,
  settings: TodayJrSettings,
  filter: RuleFilter,
  query: string,
  handlers: RuleListHandlers,
): void {
  for (const btn of els.ruleFilterButtons) {
    btn.setAttribute('aria-pressed', btn.dataset.ruleFilter === filter ? 'true' : 'false');
  }

  const allItems: RuleRowItem[] = [
    ...settings.channelOverrides.map((ov) => ({
      id: ov.id,
      name: ov.name || ov.id,
      kind: 'custom' as const,
      scope: (ov.id.startsWith('site:') ? 'site' : 'youtube') as 'youtube' | 'site',
      updatedAt: ov.updatedAt ?? 0,
      override: ov,
    })),
    ...settings.ignoredChannels.map((ig) => ({
      id: ig.id,
      name: ig.name || ig.id,
      kind: 'paused' as const,
      scope: (ig.id.startsWith('site:') ? 'site' : 'youtube') as 'youtube' | 'site',
      updatedAt: ig.updatedAt ?? 0,
    })),
  ];

  allItems.sort((a, b) =>
    b.updatedAt !== a.updatedAt ? b.updatedAt - a.updatedAt : a.name.localeCompare(b.name),
  );
  els.rulesCountBadge.textContent = String(allItems.length);

  const normalizedQuery = query.trim().toLowerCase();
  const visible = allItems.filter((item) => {
    if (filter !== 'all' && item.kind !== filter) return false;
    if (!normalizedQuery) return true;
    return (
      item.name.toLowerCase().includes(normalizedQuery) ||
      item.id.toLowerCase().includes(normalizedQuery)
    );
  });

  if (visible.length === 0) {
    els.rulesList.replaceChildren();
    els.rulesEmptyState.hidden = false;
    els.rulesEmptyState.textContent =
      allItems.length === 0
        ? 'No custom or paused channel rules yet. Customize any channel or site from the popup to see it here.'
        : 'No rules match your current filter or search.';
    return;
  }

  els.rulesEmptyState.hidden = true;
  const rows: HTMLLIElement[] = [];

  for (const item of visible) {
    const li = document.createElement('li');
    li.className = 'list-row';
    li.dataset.ruleId = item.id;

    const info = document.createElement('div');
    info.className = 'row-info';

    const titleLine = document.createElement('div');
    titleLine.className = 'row-title-line';

    const nameEl = document.createElement('span');
    nameEl.className = 'row-name';
    nameEl.textContent = item.name;

    const scopeTag = document.createElement('span');
    scopeTag.className = 'scope-tag';
    scopeTag.textContent = item.scope === 'site' ? 'Website' : 'YouTube';

    const badge = document.createElement('span');
    badge.className = 'rule-badge';
    badge.dataset.kind = item.kind;
    badge.textContent = item.kind === 'custom' ? 'Custom' : 'Paused';

    titleLine.append(nameEl, scopeTag, badge);

    const meta = document.createElement('span');
    meta.className = 'row-meta';
    if (item.override) {
      meta.textContent = `${item.override.targetWpm} wpm · ${item.override.minSpeed.toFixed(2)}× to ${item.override.maxSpeed.toFixed(2)}×`;
    } else {
      meta.textContent = 'Today Jr! is paused here (plays at 1.00×)';
    }

    info.append(titleLine, meta);

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    if (item.override) {
      actions.append(
        createActionButton('-5 wpm', 'btn-step', `Decrease WPM for ${item.name} by 5`, () => {
          handlers.onAdjustWpm(item.id, -5);
        }),
        createActionButton('+5 wpm', 'btn-step', `Increase WPM for ${item.name} by 5`, () => {
          handlers.onAdjustWpm(item.id, 5);
        }),
        createActionButton(
          'Pause',
          'btn-secondary btn-sm',
          `Pause Today Jr! on ${item.name}`,
          () => {
            handlers.onToggleMode(item.id, item.name, 'off');
          },
        ),
      );
    } else {
      actions.append(
        createActionButton(
          'Customize',
          'btn-secondary btn-sm',
          `Switch ${item.name} to custom rule`,
          () => {
            handlers.onToggleMode(item.id, item.name, 'custom');
          },
        ),
      );
    }

    actions.append(
      createActionButton('Remove', 'btn-secondary btn-sm', `Remove rule for ${item.name}`, () => {
        handlers.onRemoveRule(item.id, item.name);
      }),
    );

    li.append(info, actions);
    rows.push(li);
  }

  els.rulesList.replaceChildren(...rows);
}

export function renderSitesList(
  els: OptionsElements,
  origins: readonly string[],
  onRevoke: (originPattern: string) => void,
): void {
  els.sitesCountBadge.textContent = String(origins.length);
  if (origins.length === 0) {
    els.sitesList.replaceChildren();
    els.sitesEmptyState.hidden = false;
    return;
  }

  els.sitesEmptyState.hidden = true;
  const rows: HTMLLIElement[] = [];

  for (const pattern of origins) {
    let displayHost: string;
    try {
      displayHost = new URL(pattern.slice(0, -1)).hostname || pattern;
    } catch {
      displayHost = pattern;
    }

    const li = document.createElement('li');
    li.className = 'list-row';
    li.dataset.origin = pattern;

    const info = document.createElement('div');
    info.className = 'row-info';

    const nameEl = document.createElement('span');
    nameEl.className = 'row-name';
    nameEl.textContent = displayHost;

    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent = pattern;

    info.append(nameEl, meta);

    const actions = document.createElement('div');
    actions.className = 'row-actions';
    actions.append(
      createActionButton(
        'Remove Access',
        'btn-secondary btn-sm',
        `Revoke access for ${displayHost}`,
        () => {
          onRevoke(pattern);
        },
      ),
    );

    li.append(info, actions);
    rows.push(li);
  }

  els.sitesList.replaceChildren(...rows);
}

export function renderPendingImportSites(
  els: OptionsElements,
  pendingOrigins: readonly string[],
): void {
  if (pendingOrigins.length === 0) {
    els.pendingImportSitesBanner.hidden = true;
    return;
  }
  els.pendingImportSitesBanner.hidden = false;
  const count = pendingOrigins.length;
  els.pendingImportSitesText.textContent =
    count === 1
      ? `Imported backup includes 1 extra website (${pendingOrigins[0]}) awaiting permission.`
      : `Imported backup includes ${count} extra websites awaiting browser permission.`;
}

export function renderBackupStatus(els: OptionsElements, state: BackupStatusState | null): void {
  if (!state) {
    els.backupStatusBanner.hidden = true;
    els.backupStatusBanner.textContent = '';
    return;
  }
  els.backupStatusBanner.hidden = false;
  els.backupStatusBanner.dataset.tone = state.tone;
  els.backupStatusBanner.textContent = state.message;
}
