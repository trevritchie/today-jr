import { resolve } from 'node:path';

export const GECKO_ADDON_ID = 'today-jr@trevritchie.github.io';
export const GECKO_MIN_VERSION = '140.0';

/**
 * Parses `--target=chrome|firefox` from CLI arguments, defaulting to `chrome`.
 */
export function parseTargetArg(argv = process.argv.slice(2)) {
  let target = 'chrome';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--target' && i + 1 < argv.length) {
      target = argv[i + 1];
      i += 1;
    }
  }
  if (target !== 'chrome' && target !== 'firefox') {
    throw new Error(`Unsupported build target "${target}". Expected "chrome" or "firefox".`);
  }
  return target;
}

/**
 * Resolves target-specific output directory, esbuild engine target, and package ZIP filename.
 */
export function getTargetConfig(rootDir, pkg, target) {
  if (target === 'firefox') {
    return {
      target,
      outDirName: 'dist-firefox',
      outDir: resolve(rootDir, 'dist-firefox'),
      esbuildTarget: ['firefox140'],
      zipName: `${pkg.name}-v${pkg.version}-firefox.zip`,
    };
  }
  return {
    target,
    outDirName: 'dist',
    outDir: resolve(rootDir, 'dist'),
    esbuildTarget: ['chrome111'],
    zipName: `${pkg.name}-v${pkg.version}.zip`,
  };
}
