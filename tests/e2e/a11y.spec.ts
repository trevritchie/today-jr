import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import { closeExtensionContext, launchExtensionContext, routeMockYouTube } from './helpers';

async function runAxeAudit(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations, `${label}: ${JSON.stringify(results.violations, null, 2)}`).toEqual(
    [],
  );
}

async function revealPopupLiveStates(
  page: Page,
  tone: 'active' | 'boost' | 'manual',
): Promise<void> {
  await page.evaluate((nextTone) => {
    const show = (id: string, visible: boolean) => {
      const el = document.getElementById(id);
      if (el) el.hidden = !visible;
    };

    show('channelScopeBanner', true);
    show('noVideoView', false);
    show('siteOptInView', false);
    show('liveVideoView', true);
    show('forecastRow', true);
    show('liveRecapPeek', nextTone === 'manual');
    show('liveToolsBar', true);
    show('clearFitBtn', true);
    show('popupFitPanel', true);
    show('popupSearchPanel', true);
    show('boostSpeedRow', true);
    show('resetOptimalWpmBtn', true);
    show('optimalBadgeNote', false);
    show('activeChannelName', true);
    show('revokeSiteBtn', nextTone === 'boost');
    show('channelModeControl', true);
    show('manualOverrideBar', nextTone === 'manual');
    show('resetStatsBtn', true);

    const remainingAdjustedVal = document.getElementById('remainingAdjustedVal');
    const remainingDiffVal = document.getElementById('remainingDiffVal');
    const finishTimeVal = document.getElementById('finishTimeVal');
    if (remainingAdjustedVal) remainingAdjustedVal.textContent = '7:31';
    if (remainingDiffVal) remainingDiffVal.textContent = '(was 10:04 · -2m 33s)';
    if (finishTimeVal) finishTimeVal.textContent = 'Ends 1:31 PM';

    const recapQuote = document.getElementById('liveRecapQuote');
    if (recapQuote) recapQuote.textContent = '“…so every speaker hits your target pace.”';

    const clearFitBtn = document.getElementById('clearFitBtn');
    if (clearFitBtn) clearFitBtn.textContent = 'Fit · 240 wpm ×';

    const fitToggle = document.getElementById('toggleFitPanelBtn');
    const searchToggle = document.getElementById('toggleSearchPanelBtn');
    if (fitToggle) fitToggle.setAttribute('aria-expanded', 'true');
    if (searchToggle) searchToggle.setAttribute('aria-expanded', 'true');

    const fitChips = document.getElementById('popupFitChips');
    if (fitChips) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'popup-fit-chip';
      chip.textContent = '12m';
      fitChips.replaceChildren(chip);
    }
    const fitStatus = document.getElementById('popupFitStatus');
    if (fitStatus) {
      fitStatus.hidden = false;
      fitStatus.dataset.tone = 'info';
      fitStatus.textContent = 'Fastest at 2.50× cap: 6:10 left.';
    }

    const searchCount = document.getElementById('popupSearchCount');
    if (searchCount) searchCount.textContent = '1';
    const searchResults = document.getElementById('popupSearchResults');
    if (searchResults) {
      const hitBtn = document.createElement('button');
      hitBtn.type = 'button';
      hitBtn.className = 'popup-search-hit';
      const timeSpan = document.createElement('span');
      timeSpan.className = 'popup-hit-time';
      timeSpan.textContent = '0:10';
      const textSpan = document.createElement('span');
      textSpan.className = 'popup-hit-text';
      const mark = document.createElement('mark');
      mark.className = 'popup-hit-mark';
      mark.textContent = 'demonstration';
      textSpan.append(
        document.createTextNode('…the entire '),
        mark,
        document.createTextNode(' today.'),
      );
      hitBtn.append(timeSpan, textSpan);
      searchResults.replaceChildren(hitBtn);
    }

    const resetStatsBtn = document.getElementById('resetStatsBtn');
    if (resetStatsBtn) {
      const confirming = nextTone === 'manual';
      resetStatsBtn.dataset.confirming = confirming ? 'true' : 'false';
      resetStatsBtn.textContent = confirming ? 'Confirm?' : 'Reset';
    }

    const statusBadge = document.getElementById('statusBadge');
    if (statusBadge) {
      statusBadge.dataset.tone = nextTone;
      statusBadge.textContent =
        nextTone === 'boost' ? 'Skipping Air' : nextTone === 'manual' ? 'Manual' : 'Speaking';
    }
    const channelScopeLabel = document.getElementById('channelScopeLabel');
    if (channelScopeLabel) {
      channelScopeLabel.textContent = 'Editing MKBHD';
    }
  }, tone);
  // Allow 120ms button state transitions to settle before axe samples computed colors
  await page.waitForTimeout(160);
}

test('popup (dark & light, idle & live) and welcome page (dark & light) pass WCAG 2.2 AA', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionContext({
    prefix: 'today-jr-a11y-',
  });
  try {
    const popupPage = await context.newPage();

    // 1. Popup Dark Mode (idle + live states)
    await popupPage.emulateMedia({ colorScheme: 'dark' });
    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: 'domcontentloaded',
    });
    await popupPage.waitForTimeout(150);
    await popupPage.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await runAxeAudit(popupPage, 'popup dark idle');

    for (const tone of ['active', 'boost', 'manual'] as const) {
      await revealPopupLiveStates(popupPage, tone);
      await runAxeAudit(popupPage, `popup dark live (${tone})`);
    }
    await popupPage.evaluate(() => {
      const show = (id: string, visible: boolean) => {
        const el = document.getElementById(id);
        if (el) el.hidden = !visible;
      };
      show('siteOptInView', true);
      show('liveVideoView', false);
      show('noVideoView', false);
    });
    await runAxeAudit(popupPage, 'popup dark site opt-in');

    // 2. Popup Light Mode (idle + live states)
    await popupPage.emulateMedia({ colorScheme: 'light' });
    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: 'domcontentloaded',
    });
    await popupPage.waitForTimeout(150);
    await popupPage.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    await runAxeAudit(popupPage, 'popup light idle');

    for (const tone of ['active', 'boost', 'manual'] as const) {
      await revealPopupLiveStates(popupPage, tone);
      await runAxeAudit(popupPage, `popup light live (${tone})`);
    }
    await popupPage.evaluate(() => {
      const show = (id: string, visible: boolean) => {
        const el = document.getElementById(id);
        if (el) el.hidden = !visible;
      };
      show('siteOptInView', true);
      show('liveVideoView', false);
      show('noVideoView', false);
    });
    await runAxeAudit(popupPage, 'popup light site opt-in');

    // 3. Welcome Page Dark & Light Modes
    const welcomePage = await context.newPage();
    await welcomePage.emulateMedia({ colorScheme: 'dark' });
    await welcomePage.goto(`chrome-extension://${extensionId}/welcome/welcome.html`, {
      waitUntil: 'domcontentloaded',
    });
    await runAxeAudit(welcomePage, 'welcome dark');

    await welcomePage.emulateMedia({ colorScheme: 'light' });
    await welcomePage.waitForTimeout(100);
    await runAxeAudit(welcomePage, 'welcome light');

    // 4. Options Page Dark & Light Modes (empty + populated states)
    const optionsPage = await context.newPage();
    await optionsPage.emulateMedia({ colorScheme: 'dark' });
    await optionsPage.goto(`chrome-extension://${extensionId}/options/options.html`, {
      waitUntil: 'domcontentloaded',
    });
    await optionsPage.waitForTimeout(120);
    await runAxeAudit(optionsPage, 'options dark empty');

    await optionsPage.evaluate(async () => {
      const syncObj = await chrome.storage.sync.get('todayJrSettings');
      const existingSync = (syncObj.todayJrSettings as Record<string, unknown>) || {};
      await chrome.storage.sync.set({
        todayJrSettings: {
          ...existingSync,
          schemaVersion: 2,
          categoryRules: [
            { category: 'Comedy', mode: 'off' },
            { category: 'Education', mode: 'custom', targetWpm: 210 },
          ],
        },
      });
      await chrome.storage.local.set({
        todayJrChannelRules: {
          schemaVersion: 2,
          channelOverrides: [
            {
              id: 'UC_A11Y',
              name: 'Accessible Channel',
              targetWpm: 205,
              minSpeed: 0.5,
              maxSpeed: 2.5,
              silenceMode: 'natural',
              silenceBoostSpeed: 2.2,
              autoSkipMusic: true,
              updatedAt: Date.now(),
            },
          ],
          ignoredChannels: [{ id: 'site:example.org', name: 'example.org', updatedAt: Date.now() }],
        },
      });
      const pending = document.getElementById('pendingImportSitesBanner');
      if (pending) pending.hidden = false;
      const banner = document.getElementById('backupStatusBanner');
      if (banner) {
        banner.hidden = false;
        banner.dataset.tone = 'success';
        banner.textContent = 'Exported global settings and 2 rules.';
      }
      const err = document.getElementById('addSiteError');
      if (err) {
        err.hidden = false;
        err.textContent = 'Enter a valid website domain.';
      }
      const resetBtn = document.getElementById('resetAllSettingsBtn');
      if (resetBtn) {
        resetBtn.dataset.confirming = 'true';
        resetBtn.textContent = 'Confirm Reset?';
      }
    });
    await optionsPage.waitForTimeout(160);
    await runAxeAudit(optionsPage, 'options dark populated');

    await optionsPage.emulateMedia({ colorScheme: 'light' });
    await optionsPage.waitForTimeout(160);
    await runAxeAudit(optionsPage, 'options light populated');

    const multiLabelResults = await new AxeBuilder({ page: optionsPage })
      .withRules(['form-field-multiple-labels'])
      .analyze();
    expect(multiLabelResults.violations).toEqual([]);
  } finally {
    await closeExtensionContext(context, userDataDir);
  }
});

test('YouTube player pill shadow DOM popover and panels pass WCAG 2.2 AA', async () => {
  const { context, userDataDir } = await launchExtensionContext({
    prefix: 'today-jr-pill-a11y-',
  });
  try {
    await routeMockYouTube(context);
    const watchPage = await context.newPage();
    await watchPage.goto('https://www.youtube.com/watch?v=TEST_VID_001', {
      waitUntil: 'domcontentloaded',
    });

    await expect(watchPage.locator('#today-jr-player-pill')).toBeVisible({ timeout: 10000 });

    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-pill') as HTMLElement | null)?.click();
      (sr?.querySelector('.tj-fit-toggle-btn') as HTMLElement | null)?.click();
      (sr?.querySelector('.tj-search-toggle-btn') as HTMLElement | null)?.click();
      const input = sr?.querySelector(
        '.tj-search-panel input[type="search"]',
      ) as HTMLInputElement | null;
      if (input) {
        input.value = 'demonstration';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          return {
            open: sr?.querySelector('.tj-popover')?.getAttribute('data-open') ?? '',
            hitTime: sr?.querySelector('.tj-hit-time')?.textContent?.trim() ?? '',
          };
        }),
      )
      .toEqual({ open: 'true', hitTime: '0:10' });

    await watchPage.waitForTimeout(160);

    const pillResults = await new AxeBuilder({ page: watchPage })
      .include('#today-jr-player-pill')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      pillResults.violations,
      `player pill shadow DOM: ${JSON.stringify(pillResults.violations, null, 2)}`,
    ).toEqual([]);
  } finally {
    await closeExtensionContext(context, userDataDir);
  }
});
