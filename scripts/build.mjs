import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { generateAllIcons } from './generate-icons.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

async function buildExtension() {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  // Generate fresh PNG icons into public/icons and copy to dist/icons
  const publicIconsDir = resolve(ROOT, 'public/icons');
  generateAllIcons(publicIconsDir);
  cpSync(publicIconsDir, resolve(DIST, 'icons'), { recursive: true });

  // Copy manifest.json and popup static assets
  cpSync(resolve(ROOT, 'public/manifest.json'), resolve(DIST, 'manifest.json'));
  mkdirSync(resolve(DIST, 'popup'), { recursive: true });
  cpSync(resolve(ROOT, 'src/popup/popup.html'), resolve(DIST, 'popup/popup.html'));
  cpSync(resolve(ROOT, 'src/popup/popup.css'), resolve(DIST, 'popup/popup.css'));

  const entrypoints = [
    {
      in: resolve(ROOT, 'src/content/main-world.ts'),
      out: resolve(DIST, 'content/main-world.js'),
    },
    {
      in: resolve(ROOT, 'src/content/isolated-world.ts'),
      out: resolve(DIST, 'content/isolated-world.js'),
    },
    {
      in: resolve(ROOT, 'src/background/service-worker.ts'),
      out: resolve(DIST, 'background/service-worker.js'),
    },
    {
      in: resolve(ROOT, 'src/popup/popup.ts'),
      out: resolve(DIST, 'popup/popup.js'),
    },
  ];

  await Promise.all(
    entrypoints.map((entry) =>
      esbuild.build({
        entryPoints: [entry.in],
        outfile: entry.out,
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: ['chrome120'],
        sourcemap: false,
        minify: false,
        legalComments: 'none',
      }),
    ),
  );

  console.log('Built Today Jr! MV3 extension into dist/');
}

buildExtension().catch((err) => {
  console.error('Build failed:', err);
  process.exitCode = 1;
});
