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

interface RuleRowSpec {
  datasetKey: 'categoryRule' | 'ruleId' | 'origin';
  datasetValue: string;
  name: string;
  scopeLabel?: string;
  badge?: { kind: 'custom' | 'paused'; label: string };
  metaText: string;
  buttons: HTMLButtonElement[];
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

function renderRuleRow(spec: RuleRowSpec): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'list-row';
  li.dataset[spec.datasetKey] = spec.datasetValue;

  const info = document.createElement('div');
  info.className = 'row-info';

  const nameEl = document.createElement('span');
  nameEl.className = 'row-name';
  nameEl.textContent = spec.name;

  if (spec.scopeLabel || spec.badge) {
    const titleLine = document.createElement('div');
    titleLine.className = 'row-title-line';
    titleLine.append(nameEl);

    if (spec.scopeLabel) {
      const scopeTag = document.createElement('span');
      scopeTag.className = 'scope-tag';
      scopeTag.textContent = spec.scopeLabel;
      titleLine.append(scopeTag);
    }

    if (spec.badge) {
      const badge = document.createElement('span');
      badge.className = 'rule-badge';
      badge.dataset.kind = spec.badge.kind;
      badge.textContent = spec.badge.label;
      titleLine.append(badge);
    }

    info.append(titleLine);
  } else {
    info.append(nameEl);
  }

  const meta = document.createElement('span');
  meta.className = 'row-meta';
  meta.textContent = spec.metaText;
  info.append(meta);

  const actions = document.createElement('div');
  actions.className = 'row-actions';
  actions.append(...spec.buttons);

  li.append(info, actions);
  return li;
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
  const rows = rules.map((rule) => {
    const buttons: HTMLButtonElement[] =
      rule.mode === 'custom'
        ? [
            createActionButton(
              '-5 wpm',
              'btn-step',
              `Decrease WPM for ${rule.category} by 5`,
              () => {
                handlers.onAdjustCategoryWpm(rule.category, -5);
              },
            ),
            createActionButton(
              '+5 wpm',
              'btn-step',
              `Increase WPM for ${rule.category} by 5`,
              () => {
                handlers.onAdjustCategoryWpm(rule.category, 5);
              },
            ),
            createActionButton(
              'Pause',
              'btn-secondary btn-sm',
              `Pause ${rule.category} videos at 1.0x`,
              () => {
                handlers.onToggleCategoryMode(rule.category, 'off');
              },
            ),
          ]
        : [
            createActionButton(
              'Custom WPM',
              'btn-secondary btn-sm',
              `Assign custom WPM for ${rule.category}`,
              () => {
                handlers.onToggleCategoryMode(rule.category, 'custom');
              },
            ),
          ];

    buttons.push(
      createActionButton(
        'Remove',
        'btn-secondary btn-sm',
        `Remove category rule for ${rule.category}`,
        () => {
          handlers.onRemoveCategoryRule(rule.category);
        },
      ),
    );

    return renderRuleRow({
      datasetKey: 'categoryRule',
      datasetValue: rule.category,
      name: rule.category,
      badge: {
        kind: rule.mode === 'custom' ? 'custom' : 'paused',
        label: rule.mode === 'custom' ? 'Custom WPM' : 'Paused',
      },
      metaText:
        rule.mode === 'custom'
          ? `Applies ${rule.targetWpm ?? settings.targetWpm} wpm when channel uses Global mode`
          : 'Pauses Today Jr! at 1.00× when channel uses Global mode',
      buttons,
    });
  });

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
  const rows = visible.map((item) => {
    const buttons: HTMLButtonElement[] = item.override
      ? [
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
        ]
      : [
          createActionButton(
            'Customize',
            'btn-secondary btn-sm',
            `Switch ${item.name} to custom rule`,
            () => {
              handlers.onToggleMode(item.id, item.name, 'custom');
            },
          ),
        ];

    buttons.push(
      createActionButton('Remove', 'btn-secondary btn-sm', `Remove rule for ${item.name}`, () => {
        handlers.onRemoveRule(item.id, item.name);
      }),
    );

    return renderRuleRow({
      datasetKey: 'ruleId',
      datasetValue: item.id,
      name: item.name,
      scopeLabel: item.scope === 'site' ? 'Website' : 'YouTube',
      badge: {
        kind: item.kind,
        label: item.kind === 'custom' ? 'Custom' : 'Paused',
      },
      metaText: item.override
        ? `${item.override.targetWpm} wpm · ${item.override.minSpeed.toFixed(2)}× to ${item.override.maxSpeed.toFixed(2)}×`
        : 'Today Jr! is paused here (plays at 1.00×)',
      buttons,
    });
  });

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
  const rows = origins.map((pattern) => {
    let displayHost: string;
    try {
      displayHost = new URL(pattern.slice(0, -1)).hostname || pattern;
    } catch {
      displayHost = pattern;
    }

    return renderRuleRow({
      datasetKey: 'origin',
      datasetValue: pattern,
      name: displayHost,
      metaText: pattern,
      buttons: [
        createActionButton(
          'Remove Access',
          'btn-secondary btn-sm',
          `Revoke access for ${displayHost}`,
          () => {
            onRevoke(pattern);
          },
        ),
      ],
    });
  });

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
