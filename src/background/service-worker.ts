import { RuntimeMessage, TodayJrCommand } from '../core/types';
import { migrateIfNeeded } from '../shared/settings-store';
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
  return value === 'toggle-enabled' || value === 'increase-wpm' || value === 'decrease-wpm';
}

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    try {
      await chrome.runtime.setUninstallURL(UNINSTALL_URL);
    } catch {
      // Ignore if unsupported in test environment
    }
    await chrome.action.setBadgeBackgroundColor({ color: YT_RED_BADGE });
    await chrome.action.setBadgeTextColor({ color: YT_BADGE_TEXT });
    await migrateIfNeeded();

    if (details.reason === 'install') {
      await chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
    }
  } catch (err) {
    console.error('Today Jr! failed to initialize:', err);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (!isTodayJrCommand(command)) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.id !== 'number' || !tab.url?.startsWith('https://www.youtube.com/')) {
      return;
    }
    const msg: RuntimeMessage = { type: 'TJ_COMMAND', command };
    await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    // Active YouTube tab may still be loading or context invalidated
  }
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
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
      await chrome.action.setBadgeText({ tabId, text: message.text });
      await chrome.action.setBadgeBackgroundColor({
        tabId,
        color: message.active ? YT_RED_BADGE : YT_MUTED_BADGE,
      });
      await chrome.action.setBadgeTextColor({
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
