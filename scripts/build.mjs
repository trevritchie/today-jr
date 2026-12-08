import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import {
  GECKO_ADDON_ID,
  GECKO_MIN_VERSION,
  getTargetConfig,
  parseTargetArg,
} from './build-config.mjs';
import { generateAllIcons } from './generate-icons.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const isDev = process.argv.includes('--dev');
const target = parseTargetArg();

function createTargetManifest(baseManifest, pkgVersion, buildTarget) {
  const manifest = { ...baseManifest, version: pkgVersion };
  if (buildTarget !== 'firefox') {
    return manifest;
  }

  delete manifest.minimum_chrome_version;
  manifest.background = {
    scripts: ['background/service-worker.js'],
  };
  manifest.browser_specific_settings = {
    gecko: {
      id: GECKO_ADDON_ID,
      strict_min_version: GECKO_MIN_VERSION,
      data_collection_permissions: {
        required: ['none'],
      },
    },
  };
  return manifest;
}

async function buildExtension() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const cfg = getTargetConfig(ROOT, pkg, target);
  const outDir = cfg.outDir;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // Generate PNG icons only if missing so tracked public/icons PNGs stay clean across builds
  const publicIconsDir = resolve(ROOT, 'public/icons');
  const expectedIcons = ['icon-16.png', 'icon-48.png', 'icon-128.png'];
  if (expectedIcons.some((name) => !existsSync(resolve(publicIconsDir, name)))) {
    generateAllIcons(publicIconsDir);
  }
  cpSync(publicIconsDir, resolve(outDir, 'icons'), { recursive: true });

  // Inject package.json version and apply browser-specific MV3 manifest adjustments
  const baseManifest = JSON.parse(readFileSync(resolve(ROOT, 'public/manifest.json'), 'utf8'));
  const manifest = createTargetManifest(baseManifest, pkg.version, target);
  writeFileSync(resolve(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Copy shared, popup, welcome, and options static assets
  mkdirSync(resolve(outDir, 'shared'), { recursive: true });
  cpSync(resolve(ROOT, 'src/shared/theme.css'), resolve(outDir, 'shared/theme.css'));
  cpSync(resolve(ROOT, 'src/shared/controls.css'), resolve(outDir, 'shared/controls.css'));

  mkdirSync(resolve(outDir, 'popup'), { recursive: true });
  cpSync(resolve(ROOT, 'src/popup/popup.html'), resolve(outDir, 'popup/popup.html'));
  cpSync(resolve(ROOT, 'src/popup/popup.css'), resolve(outDir, 'popup/popup.css'));
  cpSync(resolve(ROOT, 'src/popup/tools.css'), resolve(outDir, 'popup/tools.css'));

  mkdirSync(resolve(outDir, 'welcome'), { recursive: true });
  cpSync(resolve(ROOT, 'src/welcome/welcome.html'), resolve(outDir, 'welcome/welcome.html'));
  cpSync(resolve(ROOT, 'src/welcome/welcome.css'), resolve(outDir, 'welcome/welcome.css'));

  mkdirSync(resolve(outDir, 'options'), { recursive: true });
  cpSync(resolve(ROOT, 'src/options/options.html'), resolve(outDir, 'options/options.html'));
  cpSync(resolve(ROOT, 'src/options/options.css'), resolve(outDir, 'options/options.css'));

  const entrypoints = [
    {
      in: resolve(ROOT, 'src/content/main-world.ts'),
      out: resolve(outDir, 'content/main-world.js'),
    },
    {
      in: resolve(ROOT, 'src/content/isolated-world.ts'),
      out: resolve(outDir, 'content/isolated-world.js'),
    },
    {
      in: resolve(ROOT, 'src/content/generic-main-world.ts'),
      out: resolve(outDir, 'content/generic-main-world.js'),
    },
    {
      in: resolve(ROOT, 'src/content/generic-isolated-world.ts'),
      out: resolve(outDir, 'content/generic-isolated-world.js'),
    },
    {
      in: resolve(ROOT, 'src/background/service-worker.ts'),
      out: resolve(outDir, 'background/service-worker.js'),
    },
    {
      in: resolve(ROOT, 'src/popup/popup.ts'),
      out: resolve(outDir, 'popup/popup.js'),
    },
    {
      in: resolve(ROOT, 'src/welcome/welcome.ts'),
      out: resolve(outDir, 'welcome/welcome.js'),
    },
    {
      in: resolve(ROOT, 'src/options/options.ts'),
      out: resolve(outDir, 'options/options.js'),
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
        target: cfg.esbuildTarget,
        sourcemap: false,
        minify: false,
        legalComments: 'none',
        define: {
          __DEV__: isDev ? 'true' : 'false',
          __APP_VERSION__: JSON.stringify(pkg.version),
        },
      }),
    ),
  );

  console.log(
    `Built Today Jr! MV3 extension (${target}) into ${cfg.outDirName}/${isDev ? ' (dev)' : ''}`,
  );
}

buildExtension().catch((err) => {
  console.error('Build failed:', err);
  process.exitCode = 1;
});
