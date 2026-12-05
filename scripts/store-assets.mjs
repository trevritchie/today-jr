import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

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
    import { PlayerPill, buildPillStateFromSettings } from '${ROOT}/src/content/player-pill.ts';
    import { DEFAULT_SETTINGS } from '${ROOT}/src/core/types.ts';

    let settings = { ...DEFAULT_SETTINGS, targetWpm: 235 };
    const pill = new PlayerPill({
      onToggleEnabled: () => {},
      onAdjustWpm: () => {},
      onSetTargetWpm: () => {},
      onSelectSilenceMode: () => {},
    });

    const state = buildPillStateFromSettings(
      settings,
      'speaking',
      142,
      1.65,
      'UC_mkbhd',
      'Marques Brownlee',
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
    target: ['chrome120'],
  });
  return result.outputFiles[0].text;
}

function buildStoreShellHtml({ headline, subhead, bodyHtml, width, height }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background:
          radial-gradient(circle at 18% 12%, rgba(255, 0, 51, 0.16), transparent 45%),
          radial-gradient(circle at 86% 85%, rgba(62, 166, 255, 0.10), transparent 45%),
          #0f0f0f;
        color: #f1f1f1;
        font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 36px 48px;
        gap: 24px;
      }
      .title-block {
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .title-block h1 {
        font-size: 30px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }
      .title-block p {
        font-size: 15px;
        color: #aaaaaa;
      }
      .stage {
        display: flex;
        align-items: flex-start;
        justify-content: center;
        width: 100%;
        height: 640px;
      }
      .popup-frame {
        border-radius: 16px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
        background: #0f0f0f;
        transform: scale(0.75);
        transform-origin: top center;
      }
      .popup-frame.light {
        border-color: rgba(0, 0, 0, 0.14);
        background: #ffffff;
      }
      .popup-frame iframe {
        display: block;
        border: none;
        width: 356px;
        height: 830px;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <div class="title-block">
      <h1>${headline}</h1>
      <p>${subhead}</p>
    </div>
    <div class="stage">${bodyHtml}</div>
  </body>
</html>`;
}

function buildPlayerStageHtml() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1280px;
        height: 800px;
        overflow: hidden;
        background:
          radial-gradient(circle at 20% 15%, rgba(255, 0, 51, 0.16), transparent 45%),
          radial-gradient(circle at 82% 85%, rgba(62, 166, 255, 0.10), transparent 45%),
          #0f0f0f;
        color: #f1f1f1;
        font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 36px 48px;
        gap: 24px;
      }
      .title-block { text-align: center; display: flex; flex-direction: column; gap: 6px; }
      .title-block h1 { font-size: 30px; font-weight: 700; letter-spacing: -0.02em; }
      .title-block p { font-size: 15px; color: #aaaaaa; }
      #movie_player {
        position: relative;
        width: 960px;
        height: 540px;
        border-radius: 14px;
        overflow: hidden;
        background:
          radial-gradient(circle at 32% 38%, rgba(255, 0, 51, 0.14), transparent 55%),
          radial-gradient(circle at 75% 28%, rgba(62, 166, 255, 0.10), transparent 50%),
          linear-gradient(160deg, #1b1c22 0%, #101014 100%);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
      }
      .fake-caption {
        position: absolute;
        bottom: 72px;
        left: 96px;
        background: rgba(8, 8, 8, 0.80);
        color: #fff;
        padding: 8px 14px;
        border-radius: 6px;
        font-size: 17px;
      }
      .ytp-chrome-bottom {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 54px;
        padding: 0 14px 6px;
        background: linear-gradient(transparent, rgba(0, 0, 0, 0.88));
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
      }
      .ytp-progress-bar { width: 100%; height: 3px; background: rgba(255, 255, 255, 0.25); margin-bottom: 8px; }
      .ytp-play-progress { width: 42%; height: 100%; background: #ff0033; }
      .ytp-chrome-controls { height: 38px; display: flex; align-items: center; justify-content: space-between; }
      .ytp-left-controls { display: flex; align-items: center; gap: 16px; color: #f1f1f1; font-size: 13px; }
      .ytp-right-controls { display: flex; align-items: center; height: 100%; gap: 6px; }
      .ytp-button { width: 34px; height: 34px; border: none; background: transparent; color: #f1f1f1; font-size: 13px; }
    </style>
  </head>
  <body>
    <div class="title-block">
      <h1>Every speaker at your ideal pace</h1>
      <p>Compact player-bar pill with quick controls, presets, and scroll-wheel +/-5 wpm nudges</p>
    </div>
    <div id="movie_player">
      <div class="fake-caption">"...and notice how consistent the pacing stays across speakers..."</div>
      <div class="ytp-chrome-bottom">
        <div class="ytp-progress-bar"><div class="ytp-play-progress"></div></div>
        <div class="ytp-chrome-controls">
          <div class="ytp-left-controls">
            <span>▶</span>
            <span>🔊</span>
            <span>4:18 / 14:22</span>
          </div>
          <div class="ytp-right-controls">
            <button type="button" class="ytp-button">CC</button>
            <button type="button" class="ytp-button">⚙</button>
            <button type="button" class="ytp-button">⛶</button>
          </div>
        </div>
      </div>
    </div>
    <script src="/pill-preview.js"></script>
  </body>
</html>`;
}

function buildSmallPromoHtml() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 440px;
        height: 280px;
        overflow: hidden;
        background:
          radial-gradient(circle at 22% 24%, rgba(255, 0, 51, 0.24), transparent 55%),
          radial-gradient(circle at 85% 80%, rgba(255, 26, 94, 0.14), transparent 50%),
          #0f0f0f;
        color: #f1f1f1;
        font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        padding: 24px;
        text-align: center;
      }
      img { width: 64px; height: 64px; border-radius: 14px; box-shadow: 0 12px 28px rgba(0,0,0,0.6); }
      h1 { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
      p { font-size: 14px; color: #aaaaaa; }
      .pill {
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(255, 0, 51, 0.16);
        border: 1px solid rgba(255, 0, 51, 0.42);
        color: #ff708a;
        font-size: 12px;
        font-weight: 600;
      }
    </style>
  </head>
  <body>
    <img src="/icons/icon-128.png" alt="Today Jr!" />
    <div>
      <h1>Today Jr!</h1>
      <p>YouTube WPM Speed Control</p>
    </div>
    <div class="pill">190 WPM Research Sweet Spot</div>
  </body>
</html>`;
}

function buildMarqueePromoHtml() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1400px;
        height: 560px;
        overflow: hidden;
        background:
          radial-gradient(circle at 18% 50%, rgba(255, 0, 51, 0.22), transparent 48%),
          radial-gradient(circle at 82% 20%, rgba(62, 166, 255, 0.12), transparent 45%),
          #0f0f0f;
        color: #f1f1f1;
        font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 48px 84px;
        gap: 48px;
      }
      .copy { max-width: 640px; display: flex; flex-direction: column; gap: 18px; }
      .brand { display: flex; align-items: center; gap: 16px; }
      .brand img { width: 56px; height: 56px; border-radius: 12px; }
      .brand span { font-size: 26px; font-weight: 700; }
      h1 { font-size: 46px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.12; }
      p { font-size: 18px; color: #aaaaaa; line-height: 1.5; }
      .tags { display: flex; gap: 10px; flex-wrap: wrap; }
      .tags span {
        padding: 6px 14px;
        border-radius: 999px;
        background: #181818;
        border: 1px solid rgba(255, 255, 255, 0.14);
        font-size: 13px;
        color: #f1f1f1;
      }
      .preview {
        border-radius: 16px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.78);
        transform: scale(0.64);
        transform-origin: center right;
      }
      .preview iframe { width: 356px; height: 745px; border: none; display: block; overflow: hidden; }
    </style>
  </head>
  <body>
    <div class="copy">
      <div class="brand">
        <img src="/icons/icon-128.png" alt="Today Jr!" />
        <span>Today Jr!</span>
      </div>
      <h1>Cruise control for YouTube speech.</h1>
      <p>
        Set your target Words Per Minute once. Automatically speed up slow talkers, tame rapid ones,
        skip dead air, and leave music at 1.0x.
      </p>
      <div class="tags">
        <span>190 WPM Default</span>
        <span>Skip Dead Air</span>
        <span>Per-Channel Controls</span>
        <span>100% Local</span>
      </div>
    </div>
    <div class="preview">
      <iframe src="/popup/popup.html?mock=dark"></iframe>
    </div>
  </body>
</html>`;
}

function buildChromeMockScript(initialSettings, telemetry) {
  return `
    (() => {
      const stored = ${JSON.stringify(initialSettings)};
      const telemetry = ${JSON.stringify(telemetry)};
      window.chrome = {
        storage: {
          sync: { get: async () => ({ todayJrSettings: stored }), set: async () => {} },
          local: {
            get: async () => ({
              todayJrChannelRules: {
                schemaVersion: 2,
                channelOverrides: stored.channelOverrides || [],
                ignoredChannels: stored.ignoredChannels || [],
              },
            }),
            set: async () => {},
          },
          onChanged: { addListener: () => {}, removeListener: () => {} },
        },
        tabs: {
          query: async () => [{ id: 1, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
          sendMessage: async () => ({ telemetry, settings: stored }),
        },
        commands: {
          getAll: async () => [
            { name: 'toggle-enabled', shortcut: 'Alt+J' },
            { name: 'increase-wpm', shortcut: 'Alt+Up' },
            { name: 'decrease-wpm', shortcut: 'Alt+Down' },
          ],
        },
        runtime: { sendMessage: async () => ({ ok: true }) },
      };
    })();
  `;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function renderPage(cdp, url, width, height, outPath) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Page.navigate', { url });
  await new Promise((r) => setTimeout(r, 450));
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
  assertPngDimensions(outPath, width, height);
}

async function main() {
  if (!existsSync(resolve(DIST, 'popup/popup.html'))) {
    throw new Error('dist/ not found. Run `npm run build` first.');
  }

  mkdirSync(STORE_DIR, { recursive: true });
  mkdirSync(DOCS_ASSETS_DIR, { recursive: true });

  const pillBundle = await buildPillPreviewBundle();
  const baseSettings = {
    schemaVersion: 2,
    enabled: true,
    targetWpm: 190,
    minSpeed: 0.5,
    maxSpeed: 2.5,
    silenceMode: 'natural',
    silenceBoostSpeed: 2.2,
    autoSkipMusic: true,
    showToolbarBadge: false,
    fallbackSpeed: 1.0,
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
    hasCaptions: true,
    isPlaying: true,
    youtubeTheme: 'dark',
  };

  const mocks = {
    dark: buildChromeMockScript(baseSettings, { ...liveTelemetry, youtubeTheme: 'dark' }),
    light: buildChromeMockScript(baseSettings, { ...liveTelemetry, youtubeTheme: 'light' }),
    custom: buildChromeMockScript(
      {
        ...baseSettings,
        channelOverrides: [
          {
            id: 'UCBJycsmduvYEL83R_U4JriQ',
            name: 'Marques Brownlee',
            targetWpm: 205,
            minSpeed: 0.5,
            maxSpeed: 2.5,
            silenceMode: 'natural',
            silenceBoostSpeed: 2.2,
            autoSkipMusic: true,
          },
        ],
      },
      { ...liveTelemetry, targetWpm: 205, youtubeTheme: 'dark' },
    ),
    boost: buildChromeMockScript(
      {
        ...baseSettings,
        targetWpm: 235,
        minSpeed: 0.1,
        maxSpeed: 2.8,
        silenceMode: 'boost',
        silenceBoostSpeed: 2.25,
      },
      { ...liveTelemetry, status: 'silence_boost', appliedRate: 2.25, targetWpm: 235 },
    ),
  };

  const pages = {
    '/stage-player.html': buildPlayerStageHtml(),
    '/stage-popup-dark.html': buildStoreShellHtml({
      headline: '190 WPM research sweet spot',
      subhead: 'Keeps attention locked without cognitive overload - with 4 science-backed presets',
      bodyHtml:
        '<div class="popup-frame"><iframe src="/popup/popup.html?mock=dark"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-popup-light.html': buildStoreShellHtml({
      headline: 'Matches YouTube Dark & Light mode',
      subhead: 'Automatically adapts to your active YouTube theme and system preference',
      bodyHtml:
        '<div class="popup-frame light"><iframe src="/popup/popup.html?mock=light"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-channel.html': buildStoreShellHtml({
      headline: 'Per-channel controls, Dark Reader style',
      subhead:
        'Set Global pace, customize This Channel, or turn Today Jr! Off for specific creators',
      bodyHtml:
        '<div class="popup-frame"><iframe src="/popup/popup.html?mock=custom"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-pauses.html': buildStoreShellHtml({
      headline: 'Skip dead air without clipping speech',
      subhead:
        'Lookahead Pre-Braking slows playback smoothly before the next spoken syllable arrives',
      bodyHtml:
        '<div class="popup-frame"><iframe src="/popup/popup.html?mock=boost"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/promo-small.html': buildSmallPromoHtml(),
    '/promo-marquee.html': buildMarqueePromoHtml(),
  };

  const server = createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsed.pathname === '/pill-preview.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(pillBundle);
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
        `<script>${mocks[mockKey]}</script><script src="popup.js"></script>`,
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    const rel = parsed.pathname.replace(/^\/+/, '');
    const filePath = resolve(DIST, rel);
    if (!filePath.startsWith(DIST)) {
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

  const chromiumPath = process.env.PW_CHROMIUM_PATH || '/usr/bin/chromium';
  const userDataDir = mkdtempSync(resolve(tmpdir(), 'today-jr-assets-'));
  const chrome = spawn(
    chromiumPath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const wsUrl = await new Promise((resolveWs, rejectWs) => {
    let stderrBuf = '';
    const timer = setTimeout(
      () => rejectWs(new Error(`Timeout waiting for DevTools URL: ${stderrBuf}`)),
      10000,
    );
    chrome.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolveWs(match[1]);
      }
    });
  });

  const debugOrigin = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
  const targets = await (await fetch(`${debugOrigin}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');

  try {
    const jobs = [
      ['/stage-player.html', 1280, 800, 'screenshot-1-player.png'],
      ['/stage-popup-dark.html', 1280, 800, 'screenshot-2-popup-dark.png'],
      ['/stage-popup-light.html', 1280, 800, 'screenshot-3-popup-light.png'],
      ['/stage-channel.html', 1280, 800, 'screenshot-4-channel-controls.png'],
      ['/stage-pauses.html', 1280, 800, 'screenshot-5-long-pauses.png'],
      ['/promo-small.html', 440, 280, 'promo-small-440x280.png'],
      ['/promo-marquee.html', 1400, 560, 'promo-marquee-1400x560.png'],
    ];

    for (const [path, w, h, name] of jobs) {
      const outPath = resolve(STORE_DIR, name);
      await renderPage(cdp, `${baseUrl}${path}`, w, h, outPath);
      console.log(`Generated ${w}x${h} -> ${outPath}`);
    }

    copyFileSync(
      resolve(STORE_DIR, 'screenshot-1-player.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-1-player.png'),
    );
    copyFileSync(
      resolve(STORE_DIR, 'screenshot-2-popup-dark.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-2-popup-dark.png'),
    );
    copyFileSync(
      resolve(STORE_DIR, 'screenshot-3-popup-light.png'),
      resolve(DOCS_ASSETS_DIR, 'screenshot-3-popup-light.png'),
    );
    copyFileSync(
      resolve(ROOT, 'public/icons/icon-128.png'),
      resolve(DOCS_ASSETS_DIR, 'icon-128.png'),
    );
  } finally {
    cdp.close();
    chrome.kill('SIGTERM');
    server.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
