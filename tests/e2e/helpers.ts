import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserContext, chromium } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');
const DIST = resolve(ROOT, 'dist');
const WATCH_HTML = readFileSync(resolve(__dirname, 'fixtures/watch.html'), 'utf8');
const TIMEDTEXT_JSON = readFileSync(resolve(__dirname, 'fixtures/timedtext.json'), 'utf8');

export interface ExtensionContextHandle {
  context: BrowserContext;
  userDataDir: string;
  extensionId: string;
}

export async function launchExtensionContext(options?: {
  prefix?: string;
  acceptDownloads?: boolean;
}): Promise<ExtensionContextHandle> {
  const userDataDir = mkdtempSync(resolve(tmpdir(), options?.prefix ?? 'today-jr-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    acceptDownloads: options?.acceptDownloads ?? false,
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

export async function closeExtensionContext(
  context: BrowserContext,
  userDataDir: string,
): Promise<void> {
  await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

export async function routeMockYouTube(
  context: BrowserContext,
  options?: { includeEmbeds?: boolean },
): Promise<void> {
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
    if (url.includes('/watch')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: WATCH_HTML,
      });
      return;
    }
    await route.fulfill({ status: 204, body: '' });
  });

  if (options?.includeEmbeds) {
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
  }
}
