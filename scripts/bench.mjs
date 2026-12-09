import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

async function main() {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'today-jr-bench-'));
  const outFile = resolve(tempDir, 'runner.mjs');
  try {
    const result = await esbuild.build({
      entryPoints: [resolve(ROOT, 'tests/benchmark/runner.ts')],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: ['node22'],
      packages: 'external',
    });
    writeFileSync(outFile, result.outputFiles[0].text, 'utf8');
    await import(pathToFileURL(outFile).href);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Benchmark runner failed:', err);
  process.exitCode = 1;
});
