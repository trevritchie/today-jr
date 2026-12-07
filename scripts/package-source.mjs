import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const REQUIRED_ENTRIES = [
  'src',
  'public',
  'scripts',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'docs/publishing/firefox-amo.md',
];

const OPTIONAL_ENTRIES = [
  'tests',
  '.nvmrc',
  'eslint.config.js',
  'vitest.config.ts',
  'playwright.config.ts',
  '.prettierrc.json',
  '.prettierignore',
  '.editorconfig',
  'README.md',
  'LICENSE',
  'PRIVACY.md',
  'CHANGELOG.md',
];

for (const rel of REQUIRED_ENTRIES) {
  if (!existsSync(resolve(ROOT, rel))) {
    throw new Error(`Missing required source entry for AMO source bundle: ${rel}`);
  }
}

const entries = [
  ...REQUIRED_ENTRIES,
  ...OPTIONAL_ENTRIES.filter((rel) => existsSync(resolve(ROOT, rel))),
];

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const zipName = `${pkg.name}-v${pkg.version}-source.zip`;
const outZip = resolve(ROOT, zipName);
rmSync(outZip, { force: true });

execFileSync('zip', ['-r', '-q', outZip, ...entries, '-x', '*.DS_Store'], { cwd: ROOT });
console.log(`Packaged AMO reviewer source archive -> ${outZip}`);
