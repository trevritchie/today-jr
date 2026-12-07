import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, Page, test } from '@playwright/test';

interface GenericHarness {
  sendMessage: (msg: unknown) => Promise<unknown>;
  updateSyncSettings: (patch: Record<string, unknown>) => void;
}

interface GenericHarnessWindow {
  chrome: unknown;
  __tjHarness: GenericHarness;
}

function sendHarnessMessage<T>(page: Page, msg: unknown): Promise<T> {
  return page.evaluate(
    (payload) => (window as unknown as GenericHarnessWindow).__tjHarness.sendMessage(payload),
    msg,
  ) as Promise<T>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');
const GENERIC_HTML = readFileSync(resolve(__dirname, 'fixtures/generic-video.html'), 'utf8');
const SAMPLE_VTT = readFileSync(resolve(__dirname, 'fixtures/sample.vtt'), 'utf8');
const GENERIC_MAIN_JS = readFileSync(resolve(ROOT, 'dist/content/generic-main-world.js'), 'utf8');
const GENERIC_ISOLATED_JS = readFileSync(
  resolve(ROOT, 'dist/content/generic-isolated-world.js'),
  'utf8',
);

test('generic HTML5 player adapts speed from WebVTT, respects opt-in floating pill, and tears down cleanly', async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('https://example-lecture.test/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/captions.vtt')) {
        await route.fulfill({
          status: 200,
          contentType: 'text/vtt; charset=utf-8',
          headers: { 'access-control-allow-origin': '*' },
          body: SAMPLE_VTT,
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: GENERIC_HTML,
      });
    });

    await page.goto('https://example-lecture.test/course/lesson-1', {
      waitUntil: 'domcontentloaded',
    });

    // Install lightweight WebExtension API shim simulating opted-in runtime environment
    await page.evaluate(() => {
      const syncData: Record<string, unknown> = {};
      const localData: Record<string, unknown> = {};
      const storageListeners: Array<
        (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void
      > = [];
      const messageListeners: Array<
        (
          msg: unknown,
          sender: unknown,
          sendResponse: (res?: unknown) => void,
        ) => boolean | undefined
      > = [];

      const sendToListeners = (msg: unknown) =>
        new Promise<unknown>((resolve) => {
          let responded = false;
          for (const fn of messageListeners) {
            fn(msg, {}, (res) => {
              if (!responded) {
                responded = true;
                resolve(res);
              }
            });
          }
          if (!responded) {
            window.setTimeout(() => {
              if (!responded) resolve(undefined);
            }, 60);
          }
        });

      const w = window as unknown as GenericHarnessWindow;

      w.chrome = {
        runtime: {
          id: 'test-ext-id',
          sendMessage: async () => ({ ok: true }),
          onMessage: {
            addListener: (fn: (typeof messageListeners)[number]) => messageListeners.push(fn),
            removeListener: (fn: (typeof messageListeners)[number]) => {
              const idx = messageListeners.indexOf(fn);
              if (idx >= 0) messageListeners.splice(idx, 1);
            },
          },
        },
        storage: {
          sync: {
            get: async (k: string) => (k in syncData ? { [k]: syncData[k] } : {}),
            set: async (obj: Record<string, unknown>) => Object.assign(syncData, obj),
          },
          local: {
            get: async (k: string) => (k in localData ? { [k]: localData[k] } : {}),
            set: async (obj: Record<string, unknown>) => Object.assign(localData, obj),
          },
          onChanged: {
            addListener: (fn: (typeof storageListeners)[number]) => storageListeners.push(fn),
            removeListener: (fn: (typeof storageListeners)[number]) => {
              const idx = storageListeners.indexOf(fn);
              if (idx >= 0) storageListeners.splice(idx, 1);
            },
          },
        },
      };

      w.__tjHarness = {
        sendMessage: sendToListeners,
        updateSyncSettings: (patch) => {
          const prev = (syncData.todayJrSettings as Record<string, unknown> | undefined) ?? {};
          const next = { ...prev, ...patch };
          syncData.todayJrSettings = next;
          for (const fn of storageListeners) {
            fn({ todayJrSettings: { oldValue: prev, newValue: next } }, 'sync');
          }
        },
      };
    });

    await page.addScriptTag({ content: GENERIC_MAIN_JS });
    await page.addScriptTag({ content: GENERIC_ISOLATED_JS });

    // 1. Course video's track loads silently in hidden mode and playbackRate adapts > 1.20x
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const v = document.getElementById('course-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          }),
        { timeout: 8000 },
      )
      .toBeGreaterThan(1.2);

    const checkHiddenAndPreserves = await page.evaluate(() => {
      const v = document.getElementById('course-video') as HTMLVideoElement;
      const hero = document.getElementById('hero-loop') as HTMLVideoElement;
      return {
        trackMode: v.textTracks[0]?.mode,
        preservesPitch: v.preservesPitch,
        heroRate: hero.playbackRate,
        floatingPillCount: document.querySelectorAll('#today-jr-generic-pill').length,
      };
    });
    expect(checkHiddenAndPreserves.trackMode).toBe('hidden');
    expect(checkHiddenAndPreserves.preservesPitch).toBe(true);
    expect(checkHiddenAndPreserves.heroRate).toBe(1.0);
    expect(checkHiddenAndPreserves.floatingPillCount).toBe(0);

    // 2. Verify telemetry reports generic source & site hostname
    const telemetryRes = await sendHarnessMessage<{
      telemetry?: { sourceKind?: string; channelId?: string; hasCaptions?: boolean };
    }>(page, { type: 'TJ_GET_TELEMETRY' });

    expect(telemetryRes.telemetry?.sourceKind).toBe('generic');
    expect(telemetryRes.telemetry?.channelId).toBe('site:example-lecture.test');
    expect(telemetryRes.telemetry?.hasCaptions).toBe(true);

    // 3. Manual playbackRate change triggers manual_override; clearing resumes auto pace
    await page.evaluate(() => {
      const v = document.getElementById('course-video') as HTMLVideoElement;
      v.playbackRate = 0.85;
    });
    await expect
      .poll(async () => {
        const res = await sendHarnessMessage<{ telemetry?: { status?: string } }>(page, {
          type: 'TJ_GET_TELEMETRY',
        });
        return res.telemetry?.status;
      })
      .toBe('manual_override');

    await sendHarnessMessage(page, { type: 'TJ_CLEAR_MANUAL_OVERRIDE' });
    await expect
      .poll(async () => {
        const vRate = await page.evaluate(() => {
          const v = document.getElementById('course-video') as HTMLVideoElement;
          return v.playbackRate;
        });
        return vRate > 1.2;
      })
      .toBe(true);

    // 4. Opt-in floating badge mounts cleanly when toggled on and resets cleanly on teardown
    await page.evaluate(() => {
      (window as unknown as GenericHarnessWindow).__tjHarness.updateSyncSettings({
        showGenericFloatingBadge: true,
      });
    });

    const floatingPill = page.locator('#today-jr-generic-pill');
    await expect(floatingPill).toBeVisible({ timeout: 5000 });

    await sendHarnessMessage(page, { type: 'TJ_TEARDOWN_GENERIC' });

    await expect(floatingPill).toHaveCount(0);
    const rateAfterTeardown = await page.evaluate(() => {
      const v = document.getElementById('course-video') as HTMLVideoElement;
      return v.playbackRate;
    });
    expect(rateAfterTeardown).toBe(1.0);
    expect(pageErrors).toEqual([]);
  } finally {
    await browser.close();
  }
});
