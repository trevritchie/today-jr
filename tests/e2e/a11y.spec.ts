import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, Page, test } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(__dirname, '../..', 'dist');

async function launchExtensionForA11y() {
  const userDataDir = mkdtempSync(resolve(tmpdir(), 'today-jr-a11y-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: [
      '--headless=new',
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
  }
  const extensionId = new URL(sw.url()).host;

  return { context, userDataDir, extensionId };
}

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
    show('liveVideoView', true);
    show('forecastRow', true);
    show('boostSpeedRow', true);
    show('resetOptimalWpmBtn', true);
    show('optimalBadgeNote', false);
    show('activeChannelName', true);
    show('channelModeControl', true);
    show('manualOverrideBar', nextTone === 'manual');
    show('resetStatsBtn', true);

    const remainingAdjustedVal = document.getElementById('remainingAdjustedVal');
    const remainingDiffVal = document.getElementById('remainingDiffVal');
    const finishTimeVal = document.getElementById('finishTimeVal');
    if (remainingAdjustedVal) remainingAdjustedVal.textContent = '7:31';
    if (remainingDiffVal) remainingDiffVal.textContent = '(was 10:04 · -2m 33s)';
    if (finishTimeVal) finishTimeVal.textContent = 'Ends 1:31 PM';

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
}

test('popup (dark & light, idle & live) and welcome page (dark & light) pass WCAG 2.2 AA', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionForA11y();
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
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
