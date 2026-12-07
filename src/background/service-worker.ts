import { RuntimeMessage, TodayJrCommand } from '../core/types';
import { getExt } from '../shared/browser-api';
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

const YT_RED_BADGE = '#FF0033';
const YT_MUTED_BADGE = '#606060';
const YT_BADGE_TEXT = '#FFFFFF';
const UNINSTALL_URL = 'https://trevritchie.github.io/today-jr/uninstall.html';

let statsWriteChain: Promise<void> = Promise.resolve();

function enqueueStatsOp<T>(op: () => Promise<T>): Promise<T> {
  const prev = statsWriteChain;
  let release!: () => void;
  statsWriteChain = new Promise<void>((resolve) => {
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
}

function isTodayJrCommand(value: string): value is TodayJrCommand {
  return (
    value === 'toggle-enabled' ||
    value === 'increase-wpm' ||
    value === 'decrease-wpm' ||
    value === 'slow-recap'
  );
}

const bgExt = getExt();

bgExt.runtime.onInstalled.addListener(async (details) => {
  const ext = getExt();
  try {
    try {
      await ext.runtime.setUninstallURL(UNINSTALL_URL);
    } catch {
      // Ignore if unsupported in test environment
    }
    await ext.action.setBadgeBackgroundColor({ color: YT_RED_BADGE });
    await ext.action.setBadgeTextColor({ color: YT_BADGE_TEXT });
    await migrateIfNeeded();
    await syncRegisteredGenericScripts();

    if (details.reason === 'install') {
      await ext.tabs.create({ url: ext.runtime.getURL('welcome/welcome.html') });
    }
  } catch (err) {
    console.error('Today Jr! failed to initialize:', err);
  }
});

bgExt.runtime.onStartup?.addListener(async () => {
  try {
    await syncRegisteredGenericScripts();
  } catch (err) {
    console.error('Today Jr! failed to re-sync site scripts on startup:', err);
  }
});

bgExt.permissions?.onAdded?.addListener(async (permissions) => {
  try {
    const added = filterGenericOriginPatterns(permissions.origins);
    await syncRegisteredGenericScripts();
    if (added.length > 0) {
      await injectGenericScriptsForOrigins(added);
    }
  } catch (err) {
    console.error('Today Jr! failed to register added site permission:', err);
  }
});

bgExt.permissions?.onRemoved?.addListener(async (permissions) => {
  try {
    const removed = filterGenericOriginPatterns(permissions.origins);
    await syncRegisteredGenericScripts();
    if (removed.length > 0) {
      await teardownGenericTabsForOrigins(removed);
    }
  } catch (err) {
    console.error('Today Jr! failed to unregister removed site permission:', err);
  }
});

bgExt.commands?.onCommand.addListener(async (command) => {
  if (!isTodayJrCommand(command)) return;
  try {
    const ext = getExt();
    const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.id !== 'number') {
      return;
    }
    const msg: RuntimeMessage = { type: 'TJ_COMMAND', command };
    await ext.tabs.sendMessage(tab.id, msg);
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
    void (async () => {
      try {
        await syncRegisteredGenericScripts();
        if (typeof message.tabId === 'number') {
          const tab = await getExt()
            .tabs.get(message.tabId)
            .catch(() => null);
          if (!tab?.url || !isYouTubeUrl(tab.url)) {
            await injectGenericScriptsIntoTab(message.tabId);
          }
        } else if (message.originPattern) {
          await injectGenericScriptsForOrigins([message.originPattern]);
        }
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    })();
    return true;
  }

  if (message.type === 'TJ_REVOKE_SITE') {
    if (typeof message.originPattern !== 'string' || !message.originPattern.trim()) {
      sendResponse({ ok: false });
      return false;
    }
    void (async () => {
      try {
        const ok = await revokeSiteAccess(message.originPattern);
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
  if (typeof tabId !== 'number') {
    sendResponse({ ok: false });
    return false;
  }

  void (async () => {
    try {
      const ext = getExt();
      await ext.action.setBadgeText({ tabId, text: message.text });
      await ext.action.setBadgeBackgroundColor({
        tabId,
        color: message.active ? YT_RED_BADGE : YT_MUTED_BADGE,
      });
      await ext.action.setBadgeTextColor({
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
