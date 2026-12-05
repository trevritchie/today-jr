import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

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
      throw new Error(`Disallowed file found in dist/: ${full}`);
    }
  }
}

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const distManifest = JSON.parse(readFileSync(resolve(DIST, 'manifest.json'), 'utf8'));
if (distManifest.version !== pkg.version) {
  throw new Error(
    `Version mismatch: dist/manifest.json (${distManifest.version}) !== package.json (${pkg.version})`,
  );
}

assertCleanDist(DIST);

const zipName = `${pkg.name}-v${pkg.version}.zip`;
const outZip = resolve(ROOT, zipName);
rmSync(outZip, { force: true });

// Zip strictly the built extension directory (`dist/`) so `.git`, `node_modules`, and docs are excluded.
execFileSync('zip', ['-r', '-q', outZip, '.'], { cwd: DIST });
console.log(`Packaged Chrome Web Store bundle -> ${outZip}`);
