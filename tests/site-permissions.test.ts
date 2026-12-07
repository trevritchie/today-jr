import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filterGenericOriginPatterns,
  GENERIC_ISOLATED_SCRIPT_FILE,
  GENERIC_ISOLATED_SCRIPT_ID,
  GENERIC_MAIN_SCRIPT_FILE,
  GENERIC_MAIN_SCRIPT_ID,
  isYouTubeUrl,
  normalizeSiteOriginPattern,
  normalizeUserSiteInput,
  revokeSiteAccess,
  syncRegisteredGenericScripts,
} from '../src/shared/site-permissions';
import { YOUTUBE_NOCOOKIE_ORIGIN_PATTERN, YOUTUBE_ORIGIN_PATTERN } from '../src/shared/browser-api';

describe('site-permissions URL helpers and dynamic MV3 script registration', () => {
  const scope = globalThis as unknown as { browser?: unknown; chrome?: unknown };
  let origBrowser: unknown;
  let origChrome: unknown;

  beforeEach(() => {
    origBrowser = scope.browser;
    origChrome = scope.chrome;
  });

  afterEach(() => {
    if (origBrowser === undefined) delete scope.browser;
    else scope.browser = origBrowser;
    if (origChrome === undefined) delete scope.chrome;
    else scope.chrome = origChrome;
  });

  it('normalizes generic HTTP(S) URLs and rejects YouTube Desktop, nocookie embeds, and internal URLs', () => {
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=abc')).toBe(true);
    expect(isYouTubeUrl('https://www.youtube-nocookie.com/embed/abc')).toBe(true);
    expect(isYouTubeUrl('https://vimeo.com/123')).toBe(false);

    expect(normalizeSiteOriginPattern('https://www.youtube.com/watch?v=abc')).toBeNull();
    expect(normalizeSiteOriginPattern('https://www.youtube-nocookie.com/embed/abc')).toBeNull();
    expect(normalizeSiteOriginPattern('chrome://extensions/shortcuts')).toBeNull();
    expect(normalizeSiteOriginPattern('about:debugging')).toBeNull();
    expect(normalizeSiteOriginPattern('not a url')).toBeNull();

    expect(normalizeSiteOriginPattern('https://Coursera.org/learn/ml?tab=1')).toEqual({
      origin: 'https://coursera.org',
      originPattern: 'https://coursera.org/*',
      hostname: 'coursera.org',
      siteKey: 'site:coursera.org',
    });

    expect(normalizeUserSiteInput('coursera.org')).toEqual({
      origin: 'https://coursera.org',
      originPattern: 'https://coursera.org/*',
      hostname: 'coursera.org',
      siteKey: 'site:coursera.org',
    });
    expect(normalizeUserSiteInput('http://localhost:8080/lesson')).toEqual({
      origin: 'http://localhost:8080',
      originPattern: 'http://localhost/*',
      hostname: 'localhost',
      siteKey: 'site:localhost',
    });
    expect(normalizeUserSiteInput('not-a-domain')).toBeNull();
    expect(normalizeUserSiteInput('https://www.youtube-nocookie.com/embed/abc')).toBeNull();

    expect(
      filterGenericOriginPatterns([
        YOUTUBE_ORIGIN_PATTERN,
        YOUTUBE_NOCOOKIE_ORIGIN_PATTERN,
        'https://coursera.org/*',
        'https://coursera.org/*',
        '<all_urls>',
        'https://*/*',
        'http://*/*',
        'https://*.youtube.com/*',
        'https://user:secret@vimeo.com/*',
        'http://localhost:8080/*',
      ]),
    ).toEqual(['https://coursera.org/*', 'http://localhost/*']);
  });

  it('registers, updates, and unregisters dynamic MAIN & ISOLATED scripts as origins change', async () => {
    let registeredScripts: Array<{ id: string; matches: string[] }> = [];
    let grantedOrigins: string[] = [YOUTUBE_ORIGIN_PATTERN, 'https://vimeo.com/*'];

    const getRegisteredContentScripts = vi.fn(async () => registeredScripts);
    const registerContentScripts = vi.fn(
      async (scripts: Array<{ id: string; matches: string[] }>) => {
        registeredScripts = scripts;
      },
    );
    const updateContentScripts = vi.fn(
      async (scripts: Array<{ id: string; matches: string[] }>) => {
        registeredScripts = scripts;
      },
    );
    const unregisterContentScripts = vi.fn(async () => {
      registeredScripts = [];
    });

    scope.browser = {
      permissions: {
        getAll: vi.fn(async () => ({ origins: grantedOrigins })),
        remove: vi.fn(async () => true),
      },
      scripting: {
        getRegisteredContentScripts,
        registerContentScripts,
        updateContentScripts,
        unregisterContentScripts,
      },
      tabs: {
        query: vi.fn(async () => []),
      },
    };

    // 1. Fresh registration
    expect(await syncRegisteredGenericScripts()).toEqual(['https://vimeo.com/*']);
    expect(registerContentScripts).toHaveBeenCalledWith([
      {
        id: GENERIC_MAIN_SCRIPT_ID,
        matches: ['https://vimeo.com/*'],
        excludeMatches: [YOUTUBE_ORIGIN_PATTERN, YOUTUBE_NOCOOKIE_ORIGIN_PATTERN],
        js: [GENERIC_MAIN_SCRIPT_FILE],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: true,
      },
      {
        id: GENERIC_ISOLATED_SCRIPT_ID,
        matches: ['https://vimeo.com/*'],
        excludeMatches: [YOUTUBE_ORIGIN_PATTERN, YOUTUBE_NOCOOKIE_ORIGIN_PATTERN],
        js: [GENERIC_ISOLATED_SCRIPT_FILE],
        runAt: 'document_idle',
        allFrames: true,
        world: 'ISOLATED',
        persistAcrossSessions: true,
      },
    ]);

    // 2. Subsequent addition updates existing scripts
    grantedOrigins = [YOUTUBE_ORIGIN_PATTERN, 'https://vimeo.com/*', 'https://coursera.org/*'];
    expect(await syncRegisteredGenericScripts()).toEqual([
      'https://vimeo.com/*',
      'https://coursera.org/*',
    ]);
    expect(updateContentScripts).toHaveBeenCalledTimes(1);

    // 3. Revoking built-in YouTube origins is blocked
    expect(await revokeSiteAccess(YOUTUBE_ORIGIN_PATTERN)).toBe(false);
    expect(await revokeSiteAccess(YOUTUBE_NOCOOKIE_ORIGIN_PATTERN)).toBe(false);

    // 4. Revoking all generic origins unregisters dynamic scripts cleanly
    grantedOrigins = [YOUTUBE_ORIGIN_PATTERN];
    expect(await revokeSiteAccess('https://vimeo.com/*')).toBe(true);
    expect(unregisterContentScripts).toHaveBeenCalledWith({
      ids: [GENERIC_MAIN_SCRIPT_ID, GENERIC_ISOLATED_SCRIPT_ID],
    });
  });
});
