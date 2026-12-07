export const YOUTUBE_ORIGIN = 'https://www.youtube.com';
export const YOUTUBE_ORIGIN_PATTERN = `${YOUTUBE_ORIGIN}/*`;
export const YOUTUBE_NOCOOKIE_ORIGIN = 'https://www.youtube-nocookie.com';
export const YOUTUBE_NOCOOKIE_ORIGIN_PATTERN = `${YOUTUBE_NOCOOKIE_ORIGIN}/*`;
export const YOUTUBE_ORIGINS = [YOUTUBE_ORIGIN, YOUTUBE_NOCOOKIE_ORIGIN] as const;
export const YOUTUBE_ORIGIN_PATTERNS = [
  YOUTUBE_ORIGIN_PATTERN,
  YOUTUBE_NOCOOKIE_ORIGIN_PATTERN,
] as const;

export function isYouTubeOrigin(origin: string): boolean {
  return origin === YOUTUBE_ORIGIN || origin === YOUTUBE_NOCOOKIE_ORIGIN;
}

export interface ExtCommandsApi {
  getAll?: () => Promise<chrome.commands.Command[]>;
  onCommand: typeof chrome.commands.onCommand;
  openShortcutSettings?: () => Promise<void>;
}

export type PermissionsChangeEvent = chrome.permissions.PermissionsAddedEvent & {
  removeListener?: (callback: (permissions: chrome.permissions.Permissions) => void) => void;
};

export interface ExtPermissionsApi {
  contains?: (permissions: chrome.permissions.Permissions) => Promise<boolean>;
  request?: (permissions: chrome.permissions.Permissions) => Promise<boolean>;
  remove?: (permissions: chrome.permissions.Permissions) => Promise<boolean>;
  getAll?: () => Promise<chrome.permissions.Permissions>;
  onAdded?: PermissionsChangeEvent;
  onRemoved?: PermissionsChangeEvent;
}

export type ExtApi = Omit<typeof chrome, 'commands' | 'permissions' | 'scripting'> & {
  commands?: ExtCommandsApi;
  permissions?: ExtPermissionsApi;
  scripting?: typeof chrome.scripting;
};

/**
 * Dynamically resolves the active WebExtension API namespace (`browser` first for Firefox MV3
 * Promise support, falling back to `chrome` in Chromium and unit test mocks).
 */
export function getExt(): ExtApi {
  const scope = globalThis as unknown as { browser?: ExtApi; chrome?: ExtApi };
  const api = scope.browser ?? scope.chrome;
  if (!api) {
    throw new Error('WebExtension API namespace (browser/chrome) is unavailable');
  }
  return api;
}

/**
 * Returns true when running inside an active extension execution context.
 */
export function isExtensionRuntimeAvailable(): boolean {
  try {
    return Boolean(getExt().runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Opens the browser's extension keyboard shortcut customization UI cleanly in Firefox and Chromium.
 */
export async function openShortcutSettings(): Promise<void> {
  const ext = getExt();
  if (typeof ext.commands?.openShortcutSettings === 'function') {
    await ext.commands.openShortcutSettings();
    return;
  }
  await ext.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

/**
 * Opens Today Jr!'s dedicated Options page cleanly in both Firefox and Chromium.
 */
export async function openOptionsPage(): Promise<void> {
  const ext = getExt();
  if (typeof ext.runtime?.openOptionsPage === 'function') {
    await ext.runtime.openOptionsPage();
    return;
  }
  await ext.tabs.create({ url: ext.runtime.getURL('options/options.html') });
}

/**
 * Checks whether access to a given host origin pattern is currently granted.
 */
export async function hasOriginPermission(
  originPattern: string,
  fallback = false,
): Promise<boolean> {
  try {
    const ext = getExt();
    if (typeof ext.permissions?.contains !== 'function') {
      return fallback;
    }
    return Boolean(await ext.permissions.contains({ origins: [originPattern] }));
  } catch {
    return fallback;
  }
}

/**
 * Requests host permission for a given origin pattern; must be called inside a user gesture.
 */
export async function requestOriginPermission(originPattern: string): Promise<boolean> {
  try {
    const ext = getExt();
    if (typeof ext.permissions?.request !== 'function') {
      return false;
    }
    return Boolean(await ext.permissions.request({ origins: [originPattern] }));
  } catch {
    return false;
  }
}

/**
 * Revokes an optional host permission cleanly without requiring browser restart.
 */
export async function removeOriginPermission(originPattern: string): Promise<boolean> {
  try {
    const ext = getExt();
    if (typeof ext.permissions?.remove !== 'function') {
      return false;
    }
    return Boolean(await ext.permissions.remove({ origins: [originPattern] }));
  } catch {
    return false;
  }
}

/**
 * Checks whether YouTube site access (`https://www.youtube.com/*`) is currently granted.
 */
export async function hasYouTubeHostPermission(): Promise<boolean> {
  return hasOriginPermission(YOUTUBE_ORIGIN_PATTERN, true);
}

/**
 * Requests YouTube site access (`https://www.youtube.com/*`); must be called inside a user gesture.
 */
export async function requestYouTubeHostPermission(): Promise<boolean> {
  return requestOriginPermission(YOUTUBE_ORIGIN_PATTERN);
}
