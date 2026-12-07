import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from '../src/background/service-worker';
import type { ExtApi } from '../src/shared/browser-api';

type MessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | void;

type PermAddedListener = (permissions: chrome.permissions.Permissions) => Promise<void> | void;

describe('service-worker sender authentication, queue serialization, and revocation guards', () => {
  const scope = globalThis as unknown as { browser?: unknown; chrome?: unknown };
  let origBrowser: unknown;
  let origChrome: unknown;

  beforeEach(() => {
    origBrowser = scope.browser;
    origChrome = scope.chrome;
    delete scope.browser;
    delete scope.chrome;
  });

  afterEach(() => {
    if (origBrowser === undefined) delete scope.browser;
    else scope.browser = origBrowser;
    if (origChrome === undefined) delete scope.chrome;
    else scope.chrome = origChrome;
  });

  function setupMockWorker(options?: { onGetRegistered?: () => Promise<unknown[]> }) {
    let onMessage: MessageListener | null = null;
    let onPermAdded: PermAddedListener | null = null;
    const localStorage: Record<string, unknown> = {};
    const grantedOrigins = ['https://www.youtube.com/*', 'https://vimeo.com/*'];

    const removePermSpy = vi.fn(async () => true);
    const registerScriptsSpy = vi.fn(async () => {});
    const updateScriptsSpy = vi.fn(async () => {});
    const getRegisteredSpy = vi.fn(async () =>
      options?.onGetRegistered ? options.onGetRegistered() : [],
    );

    const mockExt = {
      runtime: {
        id: 'ext-today-jr-id',
        getURL: (p: string) => `chrome-extension://ext-today-jr-id/${p}`,
        setUninstallURL: vi.fn(async () => {}),
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: {
          addListener: (fn: MessageListener) => {
            onMessage = fn;
          },
        },
      },
      permissions: {
        getAll: vi.fn(async () => ({ origins: [...grantedOrigins] })),
        remove: removePermSpy,
        onAdded: {
          addListener: (fn: PermAddedListener) => {
            onPermAdded = fn;
          },
        },
        onRemoved: { addListener: vi.fn() },
      },
      scripting: {
        getRegisteredContentScripts: getRegisteredSpy,
        registerContentScripts: registerScriptsSpy,
        updateContentScripts: updateScriptsSpy,
        unregisterContentScripts: vi.fn(async () => {}),
        executeScript: vi.fn(async () => []),
      },
      tabs: {
        query: vi.fn(async () => []),
        get: vi.fn(async () => null),
        create: vi.fn(async () => ({})),
        sendMessage: vi.fn(async () => ({})),
      },
      action: {
        setBadgeText: vi.fn(async () => {}),
        setBadgeBackgroundColor: vi.fn(async () => {}),
        setBadgeTextColor: vi.fn(async () => {}),
      },
      storage: {
        local: {
          get: vi.fn(async (k: string) => (k in localStorage ? { [k]: localStorage[k] } : {})),
          set: vi.fn(async (obj: Record<string, unknown>) => {
            Object.assign(localStorage, obj);
          }),
        },
        sync: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {}),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
      commands: {
        onCommand: { addListener: vi.fn() },
      },
    };

    scope.chrome = mockExt;
    registerServiceWorker(mockExt as unknown as ExtApi);

    const dispatchMessage = (msg: unknown, sender: chrome.runtime.MessageSender) =>
      new Promise<unknown>((resolve) => {
        if (!onMessage) throw new Error('onMessage not registered');
        let resolved = false;
        const ret = onMessage(msg, sender, (res) => {
          resolved = true;
          resolve(res);
        });
        if (!ret && !resolved) {
          resolve(undefined);
        }
      });

    return {
      dispatchMessage,
      triggerPermAdded: (origins: string[]) => onPermAdded?.({ origins }),
      removePermSpy,
      getRegisteredSpy,
      registerScriptsSpy,
    };
  }

  it('rejects privileged messages from content scripts or foreign senders and allows popup/options pages', async () => {
    const worker = setupMockWorker();

    const webContentSender: chrome.runtime.MessageSender = {
      id: 'ext-today-jr-id',
      tab: { id: 42 } as chrome.tabs.Tab,
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    };
    const foreignSender: chrome.runtime.MessageSender = {
      id: 'other-extension-id',
      url: 'chrome-extension://other-extension-id/popup.html',
    };
    const optionsTabSender: chrome.runtime.MessageSender = {
      id: 'ext-today-jr-id',
      tab: { id: 99 } as chrome.tabs.Tab,
      url: 'chrome-extension://ext-today-jr-id/options/options.html',
    };
    const popupSender: chrome.runtime.MessageSender = {
      id: 'ext-today-jr-id',
      url: 'chrome-extension://ext-today-jr-id/popup/popup.html',
    };

    expect(await worker.dispatchMessage({ type: 'TJ_RESET_STATS' }, webContentSender)).toEqual({
      ok: false,
    });
    expect(await worker.dispatchMessage({ type: 'TJ_RESET_STATS' }, foreignSender)).toEqual({
      ok: false,
    });
    expect(
      await worker.dispatchMessage(
        { type: 'TJ_SYNC_SITE_SCRIPTS', originPatterns: ['https://vimeo.com/*'] },
        webContentSender,
      ),
    ).toEqual({ ok: false });
    expect(
      await worker.dispatchMessage(
        { type: 'TJ_REVOKE_SITE', originPattern: 'https://vimeo.com/*' },
        webContentSender,
      ),
    ).toEqual({ ok: false });

    // Missing tab on stats/badge handlers must be rejected
    expect(
      await worker.dispatchMessage(
        {
          type: 'TJ_RECORD_TIME_SAVED',
          deltaSavedSec: 10,
          deltaWatchedWallSec: 20,
          isNewVideo: true,
        },
        popupSender,
      ),
    ).toEqual({ ok: false });

    // Built-in YouTube origins cannot be revoked even from options page
    expect(
      await worker.dispatchMessage(
        { type: 'TJ_REVOKE_SITE', originPattern: 'https://www.youtube.com/*' },
        optionsTabSender,
      ),
    ).toEqual({ ok: false });
    expect(worker.removePermSpy).not.toHaveBeenCalled();

    // Legitimate Options tab and Popup requests succeed
    expect(
      await worker.dispatchMessage(
        { type: 'TJ_SYNC_SITE_SCRIPTS', originPatterns: ['https://vimeo.com/*'] },
        optionsTabSender,
      ),
    ).toEqual({ ok: true });
    expect(await worker.dispatchMessage({ type: 'TJ_RESET_STATS' }, popupSender)).toMatchObject({
      ok: true,
    });
  });

  it('serializes concurrent permissions.onAdded and TJ_SYNC_SITE_SCRIPTS operations without race overlap', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;

    const worker = setupMockWorker({
      onGetRegistered: async () => {
        activeCalls += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCalls);
        await new Promise((r) => setTimeout(r, 15));
        activeCalls -= 1;
        return [];
      },
    });

    const optionsSender: chrome.runtime.MessageSender = {
      id: 'ext-today-jr-id',
      tab: { id: 7 } as chrome.tabs.Tab,
      url: 'chrome-extension://ext-today-jr-id/options/options.html',
    };

    const p1 = worker.triggerPermAdded(['https://vimeo.com/*']);
    const p2 = worker.dispatchMessage(
      { type: 'TJ_SYNC_SITE_SCRIPTS', originPatterns: ['https://vimeo.com/*'] },
      optionsSender,
    );

    const [, res2] = await Promise.all([p1, p2]);
    expect(res2).toEqual({ ok: true });
    expect(maxConcurrent).toBe(1);
    expect(worker.getRegisteredSpy).toHaveBeenCalledTimes(2);
  });
});
