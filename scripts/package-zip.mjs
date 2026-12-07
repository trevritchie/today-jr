import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GECKO_ADDON_ID, getTargetConfig, parseTargetArg } from './build-config.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const target = parseTargetArg();

function assertCleanDist(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      assertCleanDist(full);
    } else if (
      entry.name.endsWith('.ts') ||
      entry.name.endsWith('.map') ||
      entry.name.includes('.test.') ||
      entry.name.includes('.spec.')
    ) {
      throw new Error(`Disallowed file found in ${dir}: ${full}`);
    }
  }
}

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const cfg = getTargetConfig(ROOT, pkg, target);
const distManifest = JSON.parse(readFileSync(resolve(cfg.outDir, 'manifest.json'), 'utf8'));
if (distManifest.version !== pkg.version) {
  throw new Error(
    `Version mismatch: ${cfg.outDirName}/manifest.json (${distManifest.version}) !== package.json (${pkg.version})`,
  );
}

if (target === 'firefox') {
  if (distManifest.browser_specific_settings?.gecko?.id !== GECKO_ADDON_ID) {
    throw new Error(`Firefox manifest missing expected gecko.id "${GECKO_ADDON_ID}"`);
  }
  if (!Array.isArray(distManifest.background?.scripts)) {
    throw new Error('Firefox manifest must use background.scripts');
  }
}

assertCleanDist(cfg.outDir);

const outZip = resolve(ROOT, cfg.zipName);
rmSync(outZip, { force: true });

// Zip strictly the built extension directory so `.git`, `node_modules`, and docs are excluded.
execFileSync('zip', ['-r', '-q', outZip, '.'], { cwd: cfg.outDir });
const label = target === 'firefox' ? 'Firefox AMO' : 'Chrome Web Store';
console.log(`Packaged ${label} bundle -> ${outZip}`);
