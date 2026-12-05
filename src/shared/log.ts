declare const __DEV__: boolean;

/**
 * Emits debug logs only in development builds (`npm run build:dev`).
 * Compiled out in production Chrome Web Store bundles.
 */
export function debug(...args: unknown[]): void {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.debug('[Today Jr!]', ...args);
  }
}
