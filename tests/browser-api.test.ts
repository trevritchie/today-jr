import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getExt,
  hasYouTubeHostPermission,
  isExtensionRuntimeAvailable,
  isYouTubeOrigin,
  openOptionsPage,
  openShortcutSettings,
  requestOriginPermissions,
  requestYouTubeHostPermission,
  YOUTUBE_NOCOOKIE_ORIGIN,
  YOUTUBE_NOCOOKIE_ORIGIN_PATTERN,
  YOUTUBE_ORIGIN,
  YOUTUBE_ORIGIN_PATTERN,
  YOUTUBE_ORIGIN_PATTERNS,
} from '../src/shared/browser-api';

describe('browser-api cross-browser adapter', () => {
  const scope = globalThis as unknown as {
    browser?: unknown;
    chrome?: unknown;
  };
  let origBrowser: unknown;
  let origChrome: unknown;

  beforeEach(() => {
    origBrowser = scope.browser;
    origChrome = scope.chrome;
  });

  afterEach(() => {
    if (origBrowser === undefined) {
      delete scope.browser;
    } else {
      scope.browser = origBrowser;
    }
    if (origChrome === undefined) {
      delete scope.chrome;
    } else {
      scope.chrome = origChrome;
    }
  });

  it('prefers globalThis.browser over globalThis.chrome and falls back to chrome', () => {
    const firefoxNs = { runtime: { id: 'ff-id' } };
    const chromeNs = { runtime: { id: 'cr-id' } };

    scope.browser = firefoxNs;
    scope.chrome = chromeNs;
    expect(getExt()).toBe(firefoxNs);

    delete scope.browser;
    expect(getExt()).toBe(chromeNs);

    delete scope.chrome;
    expect(() => getExt()).toThrow(/unavailable/);
  });

  it('checks extension runtime availability safely even when context is missing', () => {
    scope.browser = { runtime: { id: 'today-jr@trevritchie.github.io' } };
    expect(isExtensionRuntimeAvailable()).toBe(true);

    scope.browser = { runtime: {} };
    expect(isExtensionRuntimeAvailable()).toBe(false);

    delete scope.browser;
    delete scope.chrome;
    expect(isExtensionRuntimeAvailable()).toBe(false);
  });

  it('opens native Firefox shortcut settings when available, else opens chrome://extensions/shortcuts', async () => {
    const openShortcutSettingsSpy = vi.fn().mockResolvedValue(undefined);
    const tabsCreateSpy = vi.fn().mockResolvedValue({});

    scope.browser = {
      commands: { openShortcutSettings: openShortcutSettingsSpy },
      tabs: { create: tabsCreateSpy },
    };
    await openShortcutSettings();
    expect(openShortcutSettingsSpy).toHaveBeenCalledTimes(1);
    expect(tabsCreateSpy).not.toHaveBeenCalled();

    delete scope.browser;
    scope.chrome = {
      commands: {},
      tabs: { create: tabsCreateSpy },
    };
    await openShortcutSettings();
    expect(tabsCreateSpy).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  });

  it('checks and requests both YouTube origins cleanly while preserving permissions receiver binding', async () => {
    const permissionsObj = {
      contains: vi.fn(async function (this: unknown) {
        if (this !== permissionsObj) throw new TypeError('Illegal invocation');
        return false;
      }),
      request: vi.fn(async function (this: unknown) {
        if (this !== permissionsObj) throw new TypeError('Illegal invocation');
        return true;
      }),
    };

    scope.browser = { permissions: permissionsObj };
    expect(await hasYouTubeHostPermission()).toBe(false);
    expect(permissionsObj.contains).toHaveBeenCalledWith({
      origins: [...YOUTUBE_ORIGIN_PATTERNS],
    });

    expect(await requestYouTubeHostPermission()).toBe(true);
    expect(permissionsObj.request).toHaveBeenCalledWith({
      origins: [...YOUTUBE_ORIGIN_PATTERNS],
    });

    expect(await requestOriginPermissions(['https://vimeo.com/*', 'https://coursera.org/*'])).toBe(
      true,
    );
    expect(permissionsObj.request).toHaveBeenCalledWith({
      origins: ['https://vimeo.com/*', 'https://coursera.org/*'],
    });
    expect(await requestOriginPermissions([])).toBe(false);

    scope.browser = {};
    expect(await hasYouTubeHostPermission()).toBe(true);
    expect(await requestYouTubeHostPermission()).toBe(false);

    // Keep unused constants referenced cleanly if needed
    expect(YOUTUBE_ORIGIN_PATTERN).toContain(YOUTUBE_ORIGIN);
    expect(YOUTUBE_NOCOOKIE_ORIGIN_PATTERN).toContain(YOUTUBE_NOCOOKIE_ORIGIN);
  });

  it('recognizes both youtube.com and youtube-nocookie.com origins and opens Options cleanly', async () => {
    expect(isYouTubeOrigin(YOUTUBE_ORIGIN)).toBe(true);
    expect(isYouTubeOrigin(YOUTUBE_NOCOOKIE_ORIGIN)).toBe(true);
    expect(isYouTubeOrigin('https://vimeo.com')).toBe(false);

    const openOptionsSpy = vi.fn().mockResolvedValue(undefined);
    const tabsCreateSpy = vi.fn().mockResolvedValue({});
    const getUrlSpy = vi.fn((p: string) => `chrome-extension://ext-id/${p}`);

    scope.browser = {
      runtime: { openOptionsPage: openOptionsSpy, getURL: getUrlSpy },
      tabs: { create: tabsCreateSpy },
    };
    await openOptionsPage();
    expect(openOptionsSpy).toHaveBeenCalledTimes(1);
    expect(tabsCreateSpy).not.toHaveBeenCalled();

    delete scope.browser;
    scope.chrome = {
      runtime: { getURL: getUrlSpy },
      tabs: { create: tabsCreateSpy },
    };
    await openOptionsPage();
    expect(tabsCreateSpy).toHaveBeenCalledWith({
      url: 'chrome-extension://ext-id/options/options.html',
    });
  });
});
