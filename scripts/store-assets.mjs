import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import esbuild from 'esbuild';
import { buildChromeMockScript, buildStorePages } from './store-templates.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');
const STORE_DIR = resolve(ROOT, 'store-assets');
const DOCS_ASSETS_DIR = resolve(ROOT, 'docs/assets');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json',
};

function assertPngDimensions(filePath, expectedW, expectedH) {
  const buf = readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig) || buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new Error(`Invalid PNG file: ${filePath}`);
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== expectedW || h !== expectedH) {
    throw new Error(
      `Unexpected PNG dimensions for ${filePath}: ${w}x${h} (expected ${expectedW}x${expectedH})`,
    );
  }
}

async function buildPillPreviewBundle() {
  const entryCode = `
    import { PlayerPill, buildPillStateFromSettings } from './src/content/player-pill.ts';
    import { DEFAULT_SETTINGS } from './src/core/types.ts';

    const settings = { ...DEFAULT_SETTINGS, targetWpm: 235 };
    const pill = new PlayerPill({
      onToggleEnabled: () => {},
      onAdjustWpm: () => {},
      onSetTargetWpm: () => {},
      onSelectSilenceMode: () => {},
      onTriggerSlowRecap: () => {},
      onApplyFitToTime: () => null,
      onClearFitToTime: () => {},
      onSearchTranscript: () => ({ query: '', totalMatches: 0, matches: [] }),
      onSeekToTime: () => true,
    });

    const state = buildPillStateFromSettings(
      settings,
      'speaking',
      1.65,
      {
        videoDurationSec: 862,
        rawRemainingSec: 604,
        predictedRemainingWallSec: 366,
        predictedTotalWallSec: 522,
        predictedRemainingSavedSec: 238,
        predictedTotalSavedSec: 340,
        effectiveAverageRate: 1.65,
        isApproximate: false,
      },
      {
        videoId: 'dQw4w9WgXcQ',
        hasCaptions: true,
      },
    );
    pill.ensureMounted();
    pill.update(state);
    pill.renderSyncForTest();
    pill.setPopoverOpen(true);
  `;

  const result = await esbuild.build({
    stdin: {
      contents: entryCode,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['chrome111'],
  });
  return result.outputFiles[0].text;
}

function createMockScripts() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const prevDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const prevKey = `${prevDay.getFullYear()}-${pad(prevDay.getMonth() + 1)}-${pad(prevDay.getDate())}`;
  const mockStats = {
    schemaVersion: 1,
    totalSavedSec: 52200,
    totalWatchedWallSec: 124500,
    totalVideos: 42,
    daily: [
      { date: prevKey, savedSec: 6660, watchedWallSec: 15800, videosCount: 6 },
      { date: todayKey, savedSec: 1428, watchedWallSec: 3420, videosCount: 2 },
    ],
    updatedAt: now.getTime(),
  };

  const baseSettings = {
    schemaVersion: 2,
    enabled: true,
    targetWpm: 190,
    minSpeed: 0.85,
    maxSpeed: 2.25,
    silenceMode: 'natural',
    silenceBoostSpeed: 2.2,
    autoSkipMusic: true,
    showToolbarBadge: true,
    showPlayerTimeLeft: false,
    showGenericFloatingBadge: false,
    fallbackSpeed: 1.0,
    responsiveness: 'balanced',
    rewindOnResume: false,
    recapBackSec: 5,
    recapSpeed: 1.0,
    discountFillers: false,
    easeTechnicalDensity: false,
    categoryRules: [],
    ignoredChannels: [],
    channelOverrides: [],
  };

  const liveTelemetry = {
    videoId: 'dQw4w9WgXcQ',
    title: 'Why Display Latency Matters More Than Refresh Rate',
    channelId: 'UCBJycsmduvYEL83R_U4JriQ',
    channelName: 'Marques Brownlee',
    status: 'speaking',
    speakerWpm: 142,
    averageVideoWpm: 145,
    appliedRate: 1.34,
    targetWpm: 190,
    timeSavedSec: 134,
    unsavedDeltaSec: 12,
    forecast: {
      videoDurationSec: 862,
      rawRemainingSec: 604,
      predictedRemainingWallSec: 451,
      predictedTotalWallSec: 643,
      predictedRemainingSavedSec: 153,
      predictedTotalSavedSec: 219,
      effectiveAverageRate: 1.34,
      isApproximate: false,
    },
    hasCaptions: true,
    isPlaying: true,
    youtubeTheme: 'dark',
  };

  return {
    dark: buildChromeMockScript(
      baseSettings,
      {
        ...liveTelemetry,
        youtubeTheme: 'dark',
        recapSnippet: 'When you combine adaptive pacing with active recall...',
      },
      mockStats,
    ),
    light: buildChromeMockScript(
      baseSettings,
      { ...liveTelemetry, youtubeTheme: 'light' },
      mockStats,
    ),
    custom: buildChromeMockScript(
      {
        ...baseSettings,
        silenceMode: 'boost',
        silenceBoostSpeed: 2.25,
        channelOverrides: [
          {
            id: 'UCBJycsmduvYEL83R_U4JriQ',
            name: 'Marques Brownlee',
            targetWpm: 205,
            minSpeed: 0.85,
            maxSpeed: 2.5,
            silenceMode: 'boost',
            silenceBoostSpeed: 2.25,
            autoSkipMusic: true,
          },
        ],
      },
      {
        ...liveTelemetry,
        status: 'silence_boost',
        appliedRate: 2.25,
        targetWpm: 205,
        youtubeTheme: 'dark',
      },
      mockStats,
    ),
    options: buildChromeMockScript(
      {
        ...baseSettings,
        discountFillers: true,
        easeTechnicalDensity: true,
        rewindOnResume: true,
        categoryRules: [
          { category: 'Music', mode: 'off', targetWpm: 190 },
          { category: 'Education', mode: 'custom', targetWpm: 175 },
        ],
        channelOverrides: [
          {
            id: 'UCBJycsmduvYEL83R_U4JriQ',
            name: 'Marques Brownlee',
            targetWpm: 205,
            minSpeed: 0.85,
            maxSpeed: 2.5,
            silenceMode: 'boost',
            silenceBoostSpeed: 2.25,
            autoSkipMusic: true,
          },
        ],
      },
      liveTelemetry,
      mockStats,
    ),
  };
}

async function renderPage(page, url, width, height, outPath) {
  await page.emulateMedia({ colorScheme: url.includes('stage-options') ? 'dark' : 'light' });
  await page.setViewportSize({ width, height });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  if (url.includes('stage-popup-dark')) {
    const frame = page.frameLocator('iframe').first();
    await frame
      .locator('#toggleFitPanelBtn')
      .click()
      .catch(() => {});
    await page.waitForTimeout(150);
  }
  await page.screenshot({ path: outPath });
  assertPngDimensions(outPath, width, height);
}

async function main() {
  if (!existsSync(resolve(DIST, 'popup/popup.html'))) {
    throw new Error('dist/ not found. Run `npm run build` first.');
  }

  mkdirSync(STORE_DIR, { recursive: true });
  mkdirSync(DOCS_ASSETS_DIR, { recursive: true });

  const pillBundle = await buildPillPreviewBundle();
  const mocks = createMockScripts();
  const pages = buildStorePages();

  const distPrefix = DIST.endsWith(sep) ? DIST : DIST + sep;
  const server = createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsed.pathname === '/pill-preview.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(pillBundle);
      return;
    }
    if (parsed.pathname === '/live-youtube-preview.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(readFileSync(resolve(__dirname, 'live-youtube-preview.jpg')));
      return;
    }
    if (parsed.pathname in pages) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pages[parsed.pathname]);
      return;
    }
    if (parsed.pathname === '/popup/popup.html') {
      const mockKey = parsed.searchParams.get('mock') || 'dark';
      let html = readFileSync(resolve(DIST, 'popup/popup.html'), 'utf8');
      html = html.replace(
        '<script src="popup.js"></script>',
        `<script>${mocks[mockKey] ?? mocks.dark}</script><script src="popup.js"></script>`,
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (parsed.pathname === '/options/options.html') {
      const mockKey = parsed.searchParams.get('mock') || 'options';
      let html = readFileSync(resolve(DIST, 'options/options.html'), 'utf8');
      html = html.replace(
        '<script src="options.js"></script>',
        `<script>${mocks[mockKey] ?? mocks.options}</script><script src="options.js"></script>`,
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    const rel = parsed.pathname.replace(/^\/+/, '');
    const filePath = resolve(DIST, rel);
    if (!filePath.startsWith(distPrefix)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const content = readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(filePath)] || 'application/octet-stream',
      });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
  });

  try {
    const page = await browser.newPage();
    const jobs = [
      ['/stage-presets.html', 1280, 800, 'screenshot-1-presets.png'],
      ['/stage-live-youtube.html', 1280, 800, 'screenshot-2-player.png'],
      ['/stage-channel.html', 1280, 800, 'screenshot-3-channel-controls.png'],
      ['/stage-options.html', 1280, 800, 'screenshot-4-options.png'],
      ['/stage-popup-light.html', 1280, 800, 'screenshot-5-popup-light.png'],
      ['/promo-small.html', 440, 280, 'promo-small-440x280.png'],
      ['/promo-marquee.html', 1400, 560, 'promo-marquee-1400x560.png'],
    ];

    for (const [path, w, h, name] of jobs) {
      const outPath = resolve(STORE_DIR, name);
      await renderPage(page, `${baseUrl}${path}`, w, h, outPath);
      console.log(`Generated ${w}x${h} -> ${outPath}`);
    }

    copyFileSync(
      resolve(STORE_DIR, 'screenshot-2-player.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-1-player.png'),
    );
    copyFileSync(
      resolve(STORE_DIR, 'screenshot-1-presets.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-2-popup-dark.png'),
    );
    copyFileSync(
      resolve(STORE_DIR, 'screenshot-5-popup-light.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-5-popup-light.png'),
    );
    copyFileSync(
      resolve(ROOT, 'public/icons/icon-128.png'),
      resolve(DOCS_ASSETS_DIR, 'icon-128.png'),
    );
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
