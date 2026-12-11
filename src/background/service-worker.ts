import { RuntimeMessage, TodayJrCommand } from '../core/types';
import { ExtApi, getExt } from '../shared/browser-api';
import { migrateIfNeeded } from '../shared/settings-store';
import {
  filterGenericOriginPatterns,
  injectGenericScriptsForOrigins,
  injectGenericScriptsIntoTab,
  isYouTubeUrl,
  revokeSiteAccess,
  syncRegisteredGenericScripts,
  teardownGenericTabsForOrigins,
} from '../shared/site-permissions';
import { recordLifetimeStatsDelta, resetLifetimeStats } from '../shared/stats-store';

const YT_ACTIVE_BADGE = '#181818';
const YT_MUTED_BADGE = '#606060';
const YT_BADGE_TEXT = '#FFFFFF';
const UNINSTALL_URL = 'https://trevritchie.github.io/today-jr/uninstall.html';

function createSerialQueue(): <T>(op: () => Promise<T>) => Promise<T> {
  let chain: Promise<void> = Promise.resolve();
  return <T>(op: () => Promise<T>): Promise<T> => {
    const prev = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (async () => {
      await prev;
      try {
        return await op();
      } finally {
        release();
      }
    })();
  };
}

function isTodayJrCommand(value: string): value is TodayJrCommand {
  return (
    value === 'toggle-enabled' ||
    value === 'increase-wpm' ||
    value === 'decrease-wpm' ||
    value === 'slow-recap'
  );
}

function isTrustedSender(ext: ExtApi, sender: chrome.runtime.MessageSender): boolean {
  if (ext.runtime?.id && sender.id !== ext.runtime.id) {
    return false;
  }
  return true;
}

function isExtensionPageSender(ext: ExtApi, sender: chrome.runtime.MessageSender): boolean {
  if (!isTrustedSender(ext, sender)) {
    return false;
  }
  const baseUrl = typeof ext.runtime?.getURL === 'function' ? ext.runtime.getURL('') : '';
  if (typeof sender.url === 'string' && sender.url.length > 0 && baseUrl) {
    return sender.url.startsWith(baseUrl);
  }
  return sender.tab === undefined;
}

/**
 * Registers all MV3 service-worker / background listeners with serialized stats and script-sync
 * queues and strict runtime message sender verification.
 */
export function registerServiceWorker(bgExt: ExtApi = getExt()): void {
  const enqueueStatsOp = createSerialQueue();
  const enqueueScriptSyncOp = createSerialQueue();

  bgExt.runtime.onInstalled?.addListener(async (details) => {
    try {
      try {
        await bgExt.runtime.setUninstallURL(UNINSTALL_URL);
      } catch {
        // Ignore if unsupported in test environment
      }
      await bgExt.action.setBadgeBackgroundColor({ color: YT_ACTIVE_BADGE });
      await bgExt.action.setBadgeTextColor({ color: YT_BADGE_TEXT });
      await migrateIfNeeded();
      await enqueueScriptSyncOp(() => syncRegisteredGenericScripts());

      if (details.reason === 'install') {
        await bgExt.tabs.create({ url: bgExt.runtime.getURL('welcome/welcome.html') });
      }
    } catch (err) {
      console.error('Today Jr! failed to initialize:', err);
    }
  });

  bgExt.runtime.onStartup?.addListener(async () => {
    try {
      await enqueueScriptSyncOp(() => syncRegisteredGenericScripts());
    } catch (err) {
      console.error('Today Jr! failed to re-sync site scripts on startup:', err);
    }
  });

  bgExt.permissions?.onAdded?.addListener(async (permissions) => {
    try {
      const added = filterGenericOriginPatterns(permissions.origins);
      await enqueueScriptSyncOp(async () => {
        await syncRegisteredGenericScripts();
        if (added.length > 0) {
          await injectGenericScriptsForOrigins(added);
        }
      });
    } catch (err) {
      console.error('Today Jr! failed to register added site permission:', err);
    }
  });

  bgExt.permissions?.onRemoved?.addListener(async (permissions) => {
    try {
      const removed = filterGenericOriginPatterns(permissions.origins);
      await enqueueScriptSyncOp(async () => {
        await syncRegisteredGenericScripts();
        if (removed.length > 0) {
          await teardownGenericTabsForOrigins(removed);
        }
      });
    } catch (err) {
      console.error('Today Jr! failed to unregister removed site permission:', err);
    }
  });

  bgExt.commands?.onCommand.addListener(async (command) => {
    if (!isTodayJrCommand(command)) return;
    try {
      const [tab] = await bgExt.tabs.query({ active: true, currentWindow: true });
      if (!tab || typeof tab.id !== 'number') {
        return;
      }
      const msg: RuntimeMessage = { type: 'TJ_COMMAND', command };
      await bgExt.tabs.sendMessage(tab.id, msg);
    } catch {
      // Active tab may not have Today Jr! enabled or may still be loading
    }
  });

  bgExt.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    if (message.type === 'TJ_RECORD_TIME_SAVED') {
      if (
        !isTrustedSender(bgExt, sender) ||
        typeof sender.tab?.id !== 'number' ||
        typeof message.deltaSavedSec !== 'number' ||
        !Number.isFinite(message.deltaSavedSec) ||
        typeof message.deltaWatchedWallSec !== 'number' ||
        !Number.isFinite(message.deltaWatchedWallSec)
      ) {
        sendResponse({ ok: false });
        return false;
      }

      void (async () => {
        try {
          const stats = await enqueueStatsOp(() =>
            recordLifetimeStatsDelta({
              deltaSavedSec: message.deltaSavedSec,
              deltaWatchedWallSec: message.deltaWatchedWallSec,
              isNewVideo: Boolean(message.isNewVideo),
            }),
          );
          sendResponse({ ok: true, stats });
        } catch {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    if (message.type === 'TJ_RESET_STATS') {
      if (!isExtensionPageSender(bgExt, sender)) {
        sendResponse({ ok: false });
        return false;
      }
      void (async () => {
        try {
          const stats = await enqueueStatsOp(() => resetLifetimeStats());
          sendResponse({ ok: true, stats });
        } catch {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    if (message.type === 'TJ_SYNC_SITE_SCRIPTS') {
      if (!isExtensionPageSender(bgExt, sender)) {
        sendResponse({ ok: false });
        return false;
      }
      void (async () => {
        try {
          await enqueueScriptSyncOp(async () => {
            await syncRegisteredGenericScripts();
            if (typeof message.tabId === 'number') {
              const tab = await bgExt.tabs.get(message.tabId).catch(() => null);
              if (!tab?.url || !isYouTubeUrl(tab.url)) {
                await injectGenericScriptsIntoTab(message.tabId);
              }
            } else {
              const rawOrigins = [
                ...(Array.isArray(message.originPatterns) ? message.originPatterns : []),
                ...(message.originPattern ? [message.originPattern] : []),
              ];
              const safeOrigins = filterGenericOriginPatterns(rawOrigins);
              if (safeOrigins.length > 0) {
                await injectGenericScriptsForOrigins(safeOrigins);
              }
            }
          });
          sendResponse({ ok: true });
        } catch {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    if (message.type === 'TJ_REVOKE_SITE') {
      if (
        !isExtensionPageSender(bgExt, sender) ||
        typeof message.originPattern !== 'string' ||
        !message.originPattern.trim()
      ) {
        sendResponse({ ok: false });
        return false;
      }
      void (async () => {
        try {
          const ok = await enqueueScriptSyncOp(() => revokeSiteAccess(message.originPattern));
          sendResponse({ ok });
        } catch {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    if (message.type !== 'TJ_UPDATE_BADGE') {
      return false;
    }

    const tabId = sender.tab?.id;
    if (!isTrustedSender(bgExt, sender) || typeof tabId !== 'number') {
      sendResponse({ ok: false });
      return false;
    }

    void (async () => {
      try {
        await bgExt.action.setBadgeText({ tabId, text: message.text });
        await bgExt.action.setBadgeBackgroundColor({
          tabId,
          color: message.active ? YT_ACTIVE_BADGE : YT_MUTED_BADGE,
        });
        await bgExt.action.setBadgeTextColor({
          tabId,
          color: YT_BADGE_TEXT,
        });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    })();

    return true;
  });
}

try {
  const ext = getExt();
  if (ext?.runtime?.onMessage) {
    registerServiceWorker(ext);
  }
} catch {
  // Loaded in an environment without WebExtension runtime (e.g., unit tests)
}
