import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserContext, chromium, expect, test } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');
const DIST = resolve(ROOT, 'dist');
const EMBED_HOST_HTML = readFileSync(resolve(__dirname, 'fixtures/embed-host.html'), 'utf8');
const WATCH_HTML = readFileSync(resolve(__dirname, 'fixtures/watch.html'), 'utf8');
const TIMEDTEXT_JSON = readFileSync(resolve(__dirname, 'fixtures/timedtext.json'), 'utf8');

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  userDataDir: string;
  extensionId: string;
}> {
  const userDataDir = mkdtempSync(resolve(tmpdir(), 'today-jr-embed-opt-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    acceptDownloads: true,
    args: [
      '--headless=new',
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  await context.route('https://course-portal.example/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: EMBED_HOST_HTML,
    });
  });

  await context.route('https://www.youtube-nocookie.com/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/timedtext')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: TIMEDTEXT_JSON,
      });
      return;
    }
    if (url.includes('/embed/')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: WATCH_HTML,
      });
      return;
    }
    await route.fulfill({ status: 204, body: '' });
  });

  await context.route('https://www.youtube.com/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/timedtext')) {
      const origin = route.request().headers()['origin'] ?? 'https://www.youtube.com';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
        },
        body: TIMEDTEXT_JSON,
      });
      return;
    }
    await route.fulfill({ status: 204, body: '' });
  });

  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
  }
  const extensionId = new URL(sw.url()).host;

  return { context, userDataDir, extensionId };
}

test('paces youtube-nocookie embeds inside unpermitted host pages and verifies Options rules, tuning, and JSON backup', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionContext();
  try {
    // 1. Open mock third-party course page hosting a youtube-nocookie.com embed iframe
    const hostPage = await context.newPage();
    const pageErrors: string[] = [];
    hostPage.on('pageerror', (err) => pageErrors.push(err.message));

    await hostPage.goto('https://course-portal.example/lesson', {
      waitUntil: 'domcontentloaded',
    });

    const embedPill = hostPage.frameLocator('#ytEmbed').locator('#today-jr-player-pill');
    await expect(embedPill).toBeVisible({ timeout: 10000 });

    await expect
      .poll(
        async () => {
          const embedFrame = hostPage.frame({ url: /youtube-nocookie\.com\/embed\// });
          if (!embedFrame) return 1.0;
          return embedFrame.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          });
        },
        { timeout: 8000 },
      )
      .toBeGreaterThan(1.15);

    // 2. Open Options page and verify embed tab responds without outer host permission
    const optionsPage = await context.newPage();
    const optionsErrors: string[] = [];
    optionsPage.on('pageerror', (err) => optionsErrors.push(err.message));

    await optionsPage.goto(`chrome-extension://${extensionId}/options/options.html`, {
      waitUntil: 'domcontentloaded',
    });

    const embedProbe = await optionsPage.evaluate(async () => {
      interface EmbedTelemetryProbe {
        videoId?: string | null;
        channelId?: string;
        sourceKind?: string;
        appliedRate?: number;
      }
      const perms = await chrome.permissions.getAll();
      const allTabs = await chrome.tabs.query({});
      const hostTabs = allTabs.filter((t) => typeof t.id === 'number' && !t.url);
      let telemetry: EmbedTelemetryProbe | null = null;
      for (const tab of hostTabs) {
        try {
          const res = (await chrome.tabs.sendMessage(tab.id!, {
            type: 'TJ_GET_TELEMETRY',
          })) as { telemetry?: EmbedTelemetryProbe } | undefined;
          if (res?.telemetry?.videoId) {
            telemetry = res.telemetry;
            break;
          }
        } catch {
          // Non-embed browser tab
        }
      }
      return {
        granted: perms.origins ?? [],
        hostTabCount: hostTabs.length,
        telemetry,
      };
    });

    expect(embedProbe.granted).not.toContain('https://course-portal.example/*');
    expect(embedProbe.hostTabCount).toBeGreaterThanOrEqual(1);
    expect(embedProbe.telemetry?.videoId).toBe('TEST_VID_001');
    expect(embedProbe.telemetry?.channelId).toBe('UC_E2E_CHANNEL');
    expect(embedProbe.telemetry?.sourceKind).toBe('youtube');
    expect(embedProbe.telemetry?.appliedRate ?? 1).toBeGreaterThan(1.15);

    // 3. Seed channel rules, verify search/filter/step/pause/remove + advanced controls in Options UI
    await optionsPage.evaluate(async () => {
      await chrome.storage.local.set({
        todayJrChannelRules: {
          schemaVersion: 2,
          channelOverrides: [
            {
              id: 'UC_ALPHA',
              name: 'Alpha Lectures',
              targetWpm: 210,
              minSpeed: 0.5,
              maxSpeed: 2.5,
              silenceMode: 'natural',
              silenceBoostSpeed: 2.2,
              autoSkipMusic: true,
              updatedAt: Date.now(),
            },
          ],
          ignoredChannels: [
            { id: 'site:vimeo.com', name: 'vimeo.com', updatedAt: Date.now() - 1000 },
          ],
        },
      });
    });

    await expect(optionsPage.locator('#rulesCountBadge')).toHaveText('2', { timeout: 5000 });
    await expect(optionsPage.locator('#rulesList li')).toHaveCount(2);

    // Filter to Paused rules only
    await optionsPage.locator('[data-rule-filter="paused"]').click();
    await expect(optionsPage.locator('#rulesList li')).toHaveCount(1);
    await expect(optionsPage.locator('#rulesList')).toContainText('vimeo.com');

    // Switch back to All, search Alpha, adjust +5 wpm
    await optionsPage.locator('[data-rule-filter="all"]').click();
    await optionsPage.locator('#rulesSearchInput').fill('Alpha');
    await expect(optionsPage.locator('#rulesList li')).toHaveCount(1);
    await optionsPage
      .locator('#rulesList button[aria-label="Increase WPM for Alpha Lectures by 5"]')
      .click();
    await expect(optionsPage.locator('#rulesList')).toContainText('215 wpm');

    // Clear search and adjust Advanced Pacing controls
    await optionsPage.locator('#rulesSearchInput').fill('');
    await optionsPage.locator('#fallbackSpeedRange').fill('1.5');
    await optionsPage.locator('#fallbackSpeedRange').dispatchEvent('input');
    await optionsPage.locator('#fallbackSpeedRange').dispatchEvent('change');
    await expect(optionsPage.locator('#fallbackSpeedReadout')).toHaveText('1.50×');
    await expect(optionsPage.locator('#resetFallbackBtn')).toBeVisible();

    await optionsPage.locator('[data-responsiveness="snappy"]').click();
    await expect(optionsPage.locator('[data-responsiveness="snappy"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await optionsPage.locator('#rewindOnResumeCheck').check();
    await optionsPage.locator('#discountFillersCheck').check();
    await optionsPage.locator('#easeTechnicalDensityCheck').check();

    // Configure Slow-Mo Recap sliders + Category Rules (quick preset & custom WPM form + stepper)
    await optionsPage.locator('#recapBackRange').fill('8');
    await optionsPage.locator('#recapBackRange').dispatchEvent('input');
    await optionsPage.locator('#recapBackRange').dispatchEvent('change');
    await expect(optionsPage.locator('#recapBackReadout')).toHaveText('8s');

    await optionsPage.locator('#recapSpeedRange').fill('0.85');
    await optionsPage.locator('#recapSpeedRange').dispatchEvent('input');
    await optionsPage.locator('#recapSpeedRange').dispatchEvent('change');
    await expect(optionsPage.locator('#recapSpeedReadout')).toHaveText('0.85×');

    await optionsPage.locator('[data-cat-preset="Comedy"]').click();
    await expect(optionsPage.locator('#categoryRulesCountBadge')).toHaveText('1');

    await optionsPage.locator('#categorySelect').selectOption('Education');
    await optionsPage.locator('#categoryModeSelect').selectOption('custom');
    await optionsPage.locator('#categoryWpmInput').fill('220');
    await optionsPage.locator('#addCategoryRuleBtn').click();
    await expect(optionsPage.locator('#categoryRulesCountBadge')).toHaveText('2');
    await optionsPage
      .locator('#categoryRulesList button[aria-label="Increase WPM for Education by 5"]')
      .click();
    await expect(optionsPage.locator('#categoryRulesList')).toContainText('225 wpm');

    // 4. Export settings JSON, reset all settings via two-click confirm, then re-import JSON backup
    const downloadPromise = optionsPage.waitForEvent('download');
    await optionsPage.locator('#exportSettingsBtn').click();
    const download = await downloadPromise;
    const backupPath = await download.path();
    expect(backupPath).toBeTruthy();

    const exportedJson = JSON.parse(readFileSync(backupPath!, 'utf8')) as {
      app: string;
      settings: {
        fallbackSpeed: number;
        responsiveness: string;
        rewindOnResume: boolean;
        discountFillers: boolean;
        easeTechnicalDensity: boolean;
        recapBackSec: number;
        recapSpeed: number;
        categoryRules: Array<{ category: string; mode: string; targetWpm?: number }>;
      };
    };
    expect(exportedJson.app).toBe('today-jr');
    expect(exportedJson.settings.fallbackSpeed).toBe(1.5);
    expect(exportedJson.settings.responsiveness).toBe('snappy');
    expect(exportedJson.settings.rewindOnResume).toBe(true);
    expect(exportedJson.settings.discountFillers).toBe(true);
    expect(exportedJson.settings.easeTechnicalDensity).toBe(true);
    expect(exportedJson.settings.recapBackSec).toBe(8);
    expect(exportedJson.settings.recapSpeed).toBe(0.85);
    expect(exportedJson.settings.categoryRules).toHaveLength(2);

    // Two-click reset clears rules & resets advanced knobs to defaults
    await optionsPage.locator('#resetAllSettingsBtn').click();
    await expect(optionsPage.locator('#resetAllSettingsBtn')).toHaveAttribute(
      'data-confirming',
      'true',
    );
    await optionsPage.locator('#resetAllSettingsBtn').click();

    await expect(optionsPage.locator('#rulesCountBadge')).toHaveText('0', { timeout: 5000 });
    await expect(optionsPage.locator('#categoryRulesCountBadge')).toHaveText('0');
    await expect(optionsPage.locator('#fallbackSpeedReadout')).toHaveText('1.00×');
    await expect(optionsPage.locator('#recapBackReadout')).toHaveText('5s');
    await expect(optionsPage.locator('#recapSpeedReadout')).toHaveText('1.00×');
    await expect(optionsPage.locator('[data-responsiveness="balanced"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(optionsPage.locator('#rewindOnResumeCheck')).not.toBeChecked();
    await expect(optionsPage.locator('#discountFillersCheck')).not.toBeChecked();
    await expect(optionsPage.locator('#easeTechnicalDensityCheck')).not.toBeChecked();

    // Re-import exported JSON and verify full state restoration
    await optionsPage.locator('#importFileInput').setInputFiles(backupPath!);
    await expect(optionsPage.locator('#rulesCountBadge')).toHaveText('2', { timeout: 5000 });
    await expect(optionsPage.locator('#categoryRulesCountBadge')).toHaveText('2');
    await expect(optionsPage.locator('#fallbackSpeedReadout')).toHaveText('1.50×');
    await expect(optionsPage.locator('#recapBackReadout')).toHaveText('8s');
    await expect(optionsPage.locator('#recapSpeedReadout')).toHaveText('0.85×');
    await expect(optionsPage.locator('[data-responsiveness="snappy"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(optionsPage.locator('#rewindOnResumeCheck')).toBeChecked();
    await expect(optionsPage.locator('#discountFillersCheck')).toBeChecked();
    await expect(optionsPage.locator('#easeTechnicalDensityCheck')).toBeChecked();
    await expect(optionsPage.locator('#backupStatusBanner')).toContainText('Imported settings');

    // 5. Verify Education category Pause rule propagates live to the embedded Education video (1.0x)
    await optionsPage
      .locator('#categoryRulesList button[aria-label="Pause Education videos at 1.0x"]')
      .click();

    await expect
      .poll(
        async () => {
          const embedFrame = hostPage.frame({ url: /youtube-nocookie\.com\/embed\// });
          if (!embedFrame) return 0;
          return embedFrame.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 0;
          });
        },
        { timeout: 6000 },
      )
      .toBeCloseTo(1.0, 2);

    await optionsPage
      .locator('#categoryRulesList button[aria-label="Remove category rule for Education"]')
      .click();
    await expect
      .poll(
        async () => {
          const embedFrame = hostPage.frame({ url: /youtube-nocookie\.com\/embed\// });
          if (!embedFrame) return 1.0;
          return embedFrame.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          });
        },
        { timeout: 6000 },
      )
      .toBeGreaterThan(1.15);

    expect(pageErrors).toEqual([]);
    expect(optionsErrors).toEqual([]);
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
