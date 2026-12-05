import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const zipName = `${pkg.name}-v${pkg.version}.zip`;
const outZip = resolve(ROOT, zipName);

rmSync(outZip, { force: true });

// Zip strictly the built extension directory (`dist/`) so `.git`, `node_modules`, `.env`, and `CHROMEWEBSTORE.md` are excluded.
execFileSync('zip', ['-r', '-q', outZip, '.'], { cwd: DIST });
console.log(`Packaged Chrome Web Store bundle -> ${outZip}`);
