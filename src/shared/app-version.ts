import { getExt } from './browser-api';

declare const __APP_VERSION__: string | undefined;

/**
 * Returns the current extension version injected at build time or read from `runtime.getManifest()`.
 */
export function getAppVersion(): string {
  if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()) {
    return __APP_VERSION__.trim();
  }
  try {
    const ver = getExt().runtime?.getManifest?.()?.version;
    if (typeof ver === 'string' && ver.trim()) {
      return ver.trim();
    }
  } catch {
    // Ignore when extension runtime is unavailable (e.g. unit tests)
  }
  return '0.0.0';
}
