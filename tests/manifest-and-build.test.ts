import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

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

describe('MV3 build and Chrome Extension rules', () => {
  it('builds dist/ cleanly with valid manifest, exact icon dimensions, and classic IIFE content scripts', () => {
    execFileSync('node', [resolve(ROOT, 'scripts/build.mjs')], {
      cwd: ROOT,
      stdio: 'pipe',
    });

    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
    const manifestPath = resolve(DIST, 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('Today Jr! - YouTube WPM Speed Control');
    expect(manifest.short_name).toBe('Today Jr!');
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.minimum_chrome_version).toBe('111');
    expect(manifest.homepage_url).toBe('https://trevritchie.github.io/today-jr/');
    expect(manifest.description.length).toBeLessThanOrEqual(132);
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(['https://www.youtube.com/*']);
    expect(Object.keys(manifest.commands)).toEqual([
      'toggle-enabled',
      'increase-wpm',
      'decrease-wpm',
    ]);
    expect(manifest.commands['toggle-enabled'].suggested_key.default).toBe('Alt+Shift+J');
    expect(manifest.commands['increase-wpm'].suggested_key.default).toBe('Alt+Shift+Up');
    expect(manifest.commands['decrease-wpm'].suggested_key.default).toBe('Alt+Shift+Down');

    // Verify all icons exist with exact PNG dimensions
    for (const [sizeStr, relPath] of Object.entries<string>(manifest.icons)) {
      const expectedSize = Number(sizeStr);
      const absPath = resolve(DIST, relPath);
      expect(existsSync(absPath)).toBe(true);
      expect(readPngDimensions(absPath)).toEqual({
        width: expectedSize,
        height: expectedSize,
      });
    }

    // Verify action popup, welcome page, & service worker exist
    expect(existsSync(resolve(DIST, manifest.action.default_popup))).toBe(true);
    expect(existsSync(resolve(DIST, 'welcome/welcome.html'))).toBe(true);
    expect(existsSync(resolve(DIST, 'welcome/welcome.js'))).toBe(true);
    expect(existsSync(resolve(DIST, manifest.background.service_worker))).toBe(true);

    // Verify content scripts exist and have no top-level ES import statements
    for (const cs of manifest.content_scripts) {
      for (const jsFile of cs.js) {
        const absJs = resolve(DIST, jsFile);
        expect(existsSync(absJs)).toBe(true);
        const contents = readFileSync(absJs, 'utf8');
        expect(/^\s*import\s+/m.test(contents)).toBe(false);
      }
    }

    // Verify popup and welcome HTML have no inline <script> blocks or inline event attributes
    for (const htmlRel of ['popup/popup.html', 'welcome/welcome.html']) {
      const html = readFileSync(resolve(DIST, htmlRel), 'utf8');
      expect(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)).toBe(false);
      expect(/\son[a-z]+\s*=/i.test(html)).toBe(false);
    }
  });

  it('uses async/await cleanly with zero .then() chains on chrome.* calls in src/', () => {
    const tsFiles = listSourceFiles(resolve(ROOT, 'src')).filter((f) => f.endsWith('.ts'));
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const file of tsFiles) {
      const src = readFileSync(file, 'utf8');
      expect(/chrome\.[\w.]+\([^)]*\)\s*\.then\s*\(/.test(src)).toBe(false);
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
