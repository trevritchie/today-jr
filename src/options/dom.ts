export interface OptionsElements {
  versionBadge: HTMLSpanElement;
  shortcutsBtn: HTMLButtonElement;
  welcomeBtn: HTMLButtonElement;
  fallbackSpeedRange: HTMLInputElement;
  fallbackSpeedReadout: HTMLSpanElement;
  resetFallbackBtn: HTMLButtonElement;
  responsivenessButtons: HTMLButtonElement[];
  responsivenessHint: HTMLParagraphElement;
  rewindOnResumeCheck: HTMLInputElement;
  discountFillersCheck: HTMLInputElement;
  easeTechnicalDensityCheck: HTMLInputElement;
  recapBackRange: HTMLInputElement;
  recapBackReadout: HTMLSpanElement;
  recapSpeedRange: HTMLInputElement;
  recapSpeedReadout: HTMLSpanElement;
  categoryRulesCountBadge: HTMLSpanElement;
  categoryQuickPresets: HTMLDivElement;
  categoryPresetButtons: HTMLButtonElement[];
  addCategoryRuleForm: HTMLFormElement;
  categorySelect: HTMLSelectElement;
  categoryModeSelect: HTMLSelectElement;
  categoryWpmInput: HTMLInputElement;
  addCategoryRuleBtn: HTMLButtonElement;
  categoryRulesList: HTMLUListElement;
  categoryRulesEmptyState: HTMLDivElement;
  rulesCountBadge: HTMLSpanElement;
  rulesSearchInput: HTMLInputElement;
  ruleFilterButtons: HTMLButtonElement[];
  rulesList: HTMLUListElement;
  rulesEmptyState: HTMLDivElement;
  sitesCountBadge: HTMLSpanElement;
  addSiteForm: HTMLFormElement;
  addSiteInput: HTMLInputElement;
  addSiteError: HTMLParagraphElement;
  pendingImportSitesBanner: HTMLDivElement;
  pendingImportSitesText: HTMLSpanElement;
  grantImportedSitesBtn: HTMLButtonElement;
  sitesList: HTMLUListElement;
  sitesEmptyState: HTMLDivElement;
  exportSettingsBtn: HTMLButtonElement;
  importSettingsBtn: HTMLButtonElement;
  importFileInput: HTMLInputElement;
  resetAllSettingsBtn: HTMLButtonElement;
  backupStatusBanner: HTMLDivElement;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing options element #${id}`);
  return el as T;
}

export function getOptionsElements(): OptionsElements {
  return {
    versionBadge: byId<HTMLSpanElement>('optionsVersionBadge'),
    shortcutsBtn: byId<HTMLButtonElement>('shortcutsBtn'),
    welcomeBtn: byId<HTMLButtonElement>('welcomeBtn'),
    fallbackSpeedRange: byId<HTMLInputElement>('fallbackSpeedRange'),
    fallbackSpeedReadout: byId<HTMLSpanElement>('fallbackSpeedReadout'),
    resetFallbackBtn: byId<HTMLButtonElement>('resetFallbackBtn'),
    responsivenessButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-responsiveness]'),
    ),
    responsivenessHint: byId<HTMLParagraphElement>('responsivenessHint'),
    rewindOnResumeCheck: byId<HTMLInputElement>('rewindOnResumeCheck'),
    discountFillersCheck: byId<HTMLInputElement>('discountFillersCheck'),
    easeTechnicalDensityCheck: byId<HTMLInputElement>('easeTechnicalDensityCheck'),
    recapBackRange: byId<HTMLInputElement>('recapBackRange'),
    recapBackReadout: byId<HTMLSpanElement>('recapBackReadout'),
    recapSpeedRange: byId<HTMLInputElement>('recapSpeedRange'),
    recapSpeedReadout: byId<HTMLSpanElement>('recapSpeedReadout'),
    categoryRulesCountBadge: byId<HTMLSpanElement>('categoryRulesCountBadge'),
    categoryQuickPresets: byId<HTMLDivElement>('categoryQuickPresets'),
    categoryPresetButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-cat-preset]'),
    ),
    addCategoryRuleForm: byId<HTMLFormElement>('addCategoryRuleForm'),
    categorySelect: byId<HTMLSelectElement>('categorySelect'),
    categoryModeSelect: byId<HTMLSelectElement>('categoryModeSelect'),
    categoryWpmInput: byId<HTMLInputElement>('categoryWpmInput'),
    addCategoryRuleBtn: byId<HTMLButtonElement>('addCategoryRuleBtn'),
    categoryRulesList: byId<HTMLUListElement>('categoryRulesList'),
    categoryRulesEmptyState: byId<HTMLDivElement>('categoryRulesEmptyState'),
    rulesCountBadge: byId<HTMLSpanElement>('rulesCountBadge'),
    rulesSearchInput: byId<HTMLInputElement>('rulesSearchInput'),
    ruleFilterButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-rule-filter]'),
    ),
    rulesList: byId<HTMLUListElement>('rulesList'),
    rulesEmptyState: byId<HTMLDivElement>('rulesEmptyState'),
    sitesCountBadge: byId<HTMLSpanElement>('sitesCountBadge'),
    addSiteForm: byId<HTMLFormElement>('addSiteForm'),
    addSiteInput: byId<HTMLInputElement>('addSiteInput'),
    addSiteError: byId<HTMLParagraphElement>('addSiteError'),
    pendingImportSitesBanner: byId<HTMLDivElement>('pendingImportSitesBanner'),
    pendingImportSitesText: byId<HTMLSpanElement>('pendingImportSitesText'),
    grantImportedSitesBtn: byId<HTMLButtonElement>('grantImportedSitesBtn'),
    sitesList: byId<HTMLUListElement>('sitesList'),
    sitesEmptyState: byId<HTMLDivElement>('sitesEmptyState'),
    exportSettingsBtn: byId<HTMLButtonElement>('exportSettingsBtn'),
    importSettingsBtn: byId<HTMLButtonElement>('importSettingsBtn'),
    importFileInput: byId<HTMLInputElement>('importFileInput'),
    resetAllSettingsBtn: byId<HTMLButtonElement>('resetAllSettingsBtn'),
    backupStatusBanner: byId<HTMLDivElement>('backupStatusBanner'),
  };
}
