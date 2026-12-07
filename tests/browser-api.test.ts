import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getExt,
  hasYouTubeHostPermission,
  isExtensionRuntimeAvailable,
  isYouTubeOrigin,
  openOptionsPage,
  openShortcutSettings,
  requestYouTubeHostPermission,
  YOUTUBE_NOCOOKIE_ORIGIN,
  YOUTUBE_ORIGIN,
  YOUTUBE_ORIGIN_PATTERN,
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

  it('checks and requests YouTube host permission cleanly with graceful fallbacks', async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn().mockResolvedValue(true);

    scope.browser = { permissions: { contains, request } };
    expect(await hasYouTubeHostPermission()).toBe(false);
    expect(contains).toHaveBeenCalledWith({ origins: [YOUTUBE_ORIGIN_PATTERN] });

    expect(await requestYouTubeHostPermission()).toBe(true);
    expect(request).toHaveBeenCalledWith({ origins: [YOUTUBE_ORIGIN_PATTERN] });

    scope.browser = {};
    expect(await hasYouTubeHostPermission()).toBe(true);
    expect(await requestYouTubeHostPermission()).toBe(false);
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
