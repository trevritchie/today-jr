import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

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

test('popup (dark & light) and welcome page pass WCAG 2.2 AA axe-core checks', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionForA11y();
  try {
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: 'domcontentloaded',
    });
    await popupPage.waitForTimeout(150);

    // Dark mode check
    const darkPopupResults = await new AxeBuilder({ page: popupPage })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const darkViolations = darkPopupResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(darkViolations, JSON.stringify(darkViolations, null, 2)).toEqual([]);

    // Light mode check
    await popupPage.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    const lightPopupResults = await new AxeBuilder({ page: popupPage })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const lightViolations = lightPopupResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(lightViolations, JSON.stringify(lightViolations, null, 2)).toEqual([]);

    // Welcome page check
    const welcomePage = await context.newPage();
    await welcomePage.goto(`chrome-extension://${extensionId}/welcome/welcome.html`, {
      waitUntil: 'domcontentloaded',
    });
    const welcomeResults = await new AxeBuilder({ page: welcomePage })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const welcomeViolations = welcomeResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(welcomeViolations, JSON.stringify(welcomeViolations, null, 2)).toEqual([]);
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
