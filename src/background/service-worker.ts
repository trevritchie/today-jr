import { DEFAULT_SETTINGS, RuntimeMessage, sanitizeSettings, TodayJrSettings } from '../core/types';

const STORAGE_KEY = 'todayJrSettings';
const YT_RED_BADGE = '#FF0033';
const YT_MUTED_BADGE = '#606060';
const YT_BADGE_TEXT = '#FFFFFF';

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: YT_RED_BADGE });
    await chrome.action.setBadgeTextColor({ color: YT_BADGE_TEXT });
    const existing = await chrome.storage.sync.get(STORAGE_KEY);
    const merged = sanitizeSettings(existing[STORAGE_KEY] as Partial<TodayJrSettings> | undefined);
    await chrome.storage.sync.set({ [STORAGE_KEY]: merged });
  } catch (err) {
    console.error('Today Jr! failed to initialize settings:', err);
    await chrome.storage.sync.set({ [STORAGE_KEY]: DEFAULT_SETTINGS });
  }
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (!message || message.type !== 'TJ_UPDATE_BADGE') {
    return false;
  }

  const tabId = sender.tab?.id;
  if (typeof tabId !== 'number') {
    sendResponse({ ok: false });
    return false;
  }

  (async () => {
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
