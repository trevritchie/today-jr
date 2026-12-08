import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST_CHROME = resolve(ROOT, 'dist');
const DIST_FIREFOX = resolve(ROOT, 'dist-firefox');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(buf.subarray(0, 8).equals(pngSig)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (/\.(ts|css|html|mjs|js)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

interface ManifestShape {
  manifest_version: number;
  name: string;
  short_name: string;
  version: string;
  minimum_chrome_version?: string;
  homepage_url: string;
  description: string;
  permissions: string[];
  host_permissions: string[];
  optional_host_permissions?: string[];
  options_ui?: { page: string; open_in_tab?: boolean };
  icons: Record<string, string>;
  action: { default_popup: string };
  background: { service_worker?: string; scripts?: string[] };
  commands: Record<string, { suggested_key: { default: string } }>;
  content_scripts: Array<{
    matches: string[];
    exclude_matches?: string[];
    js: string[];
    all_frames?: boolean;
    world?: string;
  }>;
  browser_specific_settings?: {
    gecko?: {
      id?: string;
      strict_min_version?: string;
      data_collection_permissions?: { required?: string[] };
    };
    gecko_android?: unknown;
  };
}

function verifyCommonBundle(
  outDir: string,
  manifest: ManifestShape,
  expectedVersion: string,
): void {
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.name).toBe('Today Jr! - YouTube WPM Speed Control');
  expect(manifest.short_name).toBe('Today Jr!');
  expect(manifest.version).toBe(expectedVersion);
  expect(manifest.homepage_url).toBe('https://trevritchie.github.io/today-jr/');
  expect(manifest.description.length).toBeLessThanOrEqual(132);
  expect(manifest.permissions).toEqual(['storage', 'activeTab', 'scripting']);
  expect(manifest.host_permissions).toEqual([
    'https://www.youtube.com/*',
    'https://www.youtube-nocookie.com/*',
  ]);
  expect(manifest.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
  expect(manifest.options_ui).toEqual({
    page: 'options/options.html',
    open_in_tab: true,
  });
  expect(manifest.content_scripts.some((cs) => Boolean(cs.all_frames))).toBe(true);
  expect(Object.keys(manifest.commands)).toEqual([
    'toggle-enabled',
    'increase-wpm',
    'decrease-wpm',
    'slow-recap',
  ]);
  expect(
    Object.values(manifest.commands).filter((cmd) => Boolean(cmd.suggested_key)).length,
  ).toBeLessThanOrEqual(4);
  expect(manifest.commands['toggle-enabled'].suggested_key.default).toBe('Alt+Shift+J');
  expect(manifest.commands['increase-wpm'].suggested_key.default).toBe('Alt+Shift+Up');
  expect(manifest.commands['decrease-wpm'].suggested_key.default).toBe('Alt+Shift+Down');
  expect(manifest.commands['slow-recap'].suggested_key.default).toBe('Alt+Shift+Left');

  // Verify all icons exist with exact PNG dimensions
  for (const [sizeStr, relPath] of Object.entries(manifest.icons)) {
    const expectedSize = Number(sizeStr);
    const absPath = resolve(outDir, relPath);
    expect(existsSync(absPath)).toBe(true);
    expect(readPngDimensions(absPath)).toEqual({
      width: expectedSize,
      height: expectedSize,
    });
  }

  // Verify action popup, welcome page, and options page assets exist
  expect(existsSync(resolve(outDir, manifest.action.default_popup))).toBe(true);
  expect(existsSync(resolve(outDir, 'shared/theme.css'))).toBe(true);
  expect(existsSync(resolve(outDir, 'shared/controls.css'))).toBe(true);
  expect(existsSync(resolve(outDir, 'popup/popup.css'))).toBe(true);
  expect(existsSync(resolve(outDir, 'popup/tools.css'))).toBe(true);
  expect(existsSync(resolve(outDir, 'welcome/welcome.html'))).toBe(true);
  expect(existsSync(resolve(outDir, 'welcome/welcome.js'))).toBe(true);
  expect(existsSync(resolve(outDir, 'options/options.html'))).toBe(true);
  expect(existsSync(resolve(outDir, 'options/options.css'))).toBe(true);
  expect(existsSync(resolve(outDir, 'options/options.js'))).toBe(true);

  // Verify content scripts and compiled generic HTML5 scripts exist with no ES imports
  const jsFiles = [
    ...new Set([
      ...manifest.content_scripts.flatMap((cs) => cs.js),
      'content/generic-main-world.js',
      'content/generic-isolated-world.js',
      'options/options.js',
    ]),
  ];
  for (const jsFile of jsFiles) {
    const absJs = resolve(outDir, jsFile);
    expect(existsSync(absJs)).toBe(true);
    const contents = readFileSync(absJs, 'utf8');
    expect(/^\s*import\s+/m.test(contents)).toBe(false);
  }

  // Verify popup, welcome, and options HTML have no inline <script> blocks or inline event attributes
  for (const htmlRel of ['popup/popup.html', 'welcome/welcome.html', 'options/options.html']) {
    const html = readFileSync(resolve(outDir, htmlRel), 'utf8');
    expect(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)).toBe(false);
    expect(/\son[a-z]+\s*=/i.test(html)).toBe(false);
  }
}

describe('MV3 build, Chrome & Firefox rules', () => {
  it('builds dist/ cleanly for Chrome with valid manifest and service worker', () => {
    execFileSync('node', [resolve(ROOT, 'scripts/build.mjs'), '--target=chrome'], {
      cwd: ROOT,
      stdio: 'pipe',
    });

    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    const manifestPath = resolve(DIST_CHROME, 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestShape;
    verifyCommonBundle(DIST_CHROME, manifest, pkg.version);
    expect(manifest.minimum_chrome_version).toBe('111');
    expect(manifest.browser_specific_settings).toBeUndefined();
    expect(manifest.background.service_worker).toBe('background/service-worker.js');
    expect(existsSync(resolve(DIST_CHROME, manifest.background.service_worker!))).toBe(true);
  });

  it('builds dist-firefox/ cleanly with AMO Gecko settings and passes addons-linter with 0 errors', () => {
    execFileSync('node', [resolve(ROOT, 'scripts/build.mjs'), '--target=firefox'], {
      cwd: ROOT,
      stdio: 'pipe',
    });

    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    const manifestPath = resolve(DIST_FIREFOX, 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestShape;
    verifyCommonBundle(DIST_FIREFOX, manifest, pkg.version);
    expect(manifest.minimum_chrome_version).toBeUndefined();
    expect(manifest.background).toEqual({ scripts: ['background/service-worker.js'] });
    expect(existsSync(resolve(DIST_FIREFOX, 'background/service-worker.js'))).toBe(true);
    expect(manifest.browser_specific_settings?.gecko).toEqual({
      id: 'today-jr@trevritchie.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: {
        required: ['none'],
      },
    });
    expect(manifest.browser_specific_settings?.gecko_android).toBeUndefined();

    const linterBin = resolve(ROOT, 'node_modules/.bin/addons-linter');
    const rawReport = execFileSync(linterBin, [DIST_FIREFOX, '--output=json'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const report = JSON.parse(rawReport) as {
      summary: { errors: number; warnings: number };
      errors: unknown[];
    };
    expect(report.summary.errors).toBe(0);
    expect(report.errors).toEqual([]);
  });

  it('uses getExt() async/await cleanly with zero .then() chains or direct chrome.* calls in src/', () => {
    const tsFiles = listSourceFiles(resolve(ROOT, 'src')).filter((f) => f.endsWith('.ts'));
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const file of tsFiles) {
      const src = readFileSync(file, 'utf8');
      expect(/(?:chrome|getExt\(\))\.[\w.]+\([^)]*\)\s*\.then\s*\(/.test(src)).toBe(false);

      if (!file.endsWith('browser-api.ts')) {
        const hasDirectChromeCall =
          /\bchrome\.(?:action|commands|permissions|tabs)\b|\bchrome\.runtime\.(?!MessageSender\b)|\bchrome\.storage\.(?!StorageChange\b)/.test(
            src,
          );
        expect(hasDirectChromeCall, `Direct chrome.* runtime access found in ${file}`).toBe(false);
      }
    }
  });

  it('keeps every source and script file strictly under 1,000 lines', () => {
    const allFiles = [
      ...listSourceFiles(resolve(ROOT, 'src')),
      ...listSourceFiles(resolve(ROOT, 'scripts')),
    ];
    expect(allFiles.length).toBeGreaterThan(0);

    for (const file of allFiles) {
      const lineCount = readFileSync(file, 'utf8').split('\n').length;
      expect(lineCount, `${file} has ${lineCount} lines`).toBeLessThan(1000);
    }
  });
});
