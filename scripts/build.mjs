import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { generateAllIcons } from './generate-icons.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');
const isDev = process.argv.includes('--dev');

async function buildExtension() {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  // Generate PNG icons only if missing so tracked public/icons PNGs stay clean across builds
  const publicIconsDir = resolve(ROOT, 'public/icons');
  const expectedIcons = ['icon-16.png', 'icon-48.png', 'icon-128.png'];
  if (expectedIcons.some((name) => !existsSync(resolve(publicIconsDir, name)))) {
    generateAllIcons(publicIconsDir);
  }
  cpSync(publicIconsDir, resolve(DIST, 'icons'), { recursive: true });

  // Inject package.json version into dist/manifest.json (single source of truth)
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(resolve(ROOT, 'public/manifest.json'), 'utf8'));
  manifest.version = pkg.version;
  writeFileSync(resolve(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Copy popup and welcome static assets
  mkdirSync(resolve(DIST, 'popup'), { recursive: true });
  cpSync(resolve(ROOT, 'src/popup/popup.html'), resolve(DIST, 'popup/popup.html'));
  cpSync(resolve(ROOT, 'src/popup/tokens.css'), resolve(DIST, 'popup/tokens.css'));
  cpSync(resolve(ROOT, 'src/popup/popup.css'), resolve(DIST, 'popup/popup.css'));

  mkdirSync(resolve(DIST, 'welcome'), { recursive: true });
  cpSync(resolve(ROOT, 'src/welcome/welcome.html'), resolve(DIST, 'welcome/welcome.html'));
  cpSync(resolve(ROOT, 'src/welcome/welcome.css'), resolve(DIST, 'welcome/welcome.css'));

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
    {
      in: resolve(ROOT, 'src/welcome/welcome.ts'),
      out: resolve(DIST, 'welcome/welcome.js'),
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
        target: ['chrome111'],
        sourcemap: false,
        minify: false,
        legalComments: 'none',
        define: {
          __DEV__: isDev ? 'true' : 'false',
        },
      }),
    ),
  );

  console.log(`Built Today Jr! MV3 extension into dist/${isDev ? ' (dev)' : ''}`);
}

buildExtension().catch((err) => {
  console.error('Build failed:', err);
  process.exitCode = 1;
});
