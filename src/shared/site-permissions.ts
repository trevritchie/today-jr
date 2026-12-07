import {
  filterGenericOriginPatterns,
  isYouTubeUrl,
  normalizeGenericOriginPattern,
  normalizeSiteOriginPattern,
  normalizeUserSiteInput,
  SiteOriginInfo,
  YOUTUBE_ORIGIN_PATTERNS,
} from '../core/origin-patterns';
import { getExt, removeOriginPermission } from './browser-api';
import { debug } from './log';

export {
  filterGenericOriginPatterns,
  isYouTubeUrl,
  normalizeGenericOriginPattern,
  normalizeSiteOriginPattern,
  normalizeUserSiteInput,
};
export type { SiteOriginInfo };

export const GENERIC_MAIN_SCRIPT_ID = 'today-jr-generic-main';
export const GENERIC_ISOLATED_SCRIPT_ID = 'today-jr-generic-isolated';
export const GENERIC_MAIN_SCRIPT_FILE = 'content/generic-main-world.js';
export const GENERIC_ISOLATED_SCRIPT_FILE = 'content/generic-isolated-world.js';

/**
 * Lists all user-granted non-YouTube host origin patterns from `permissions.getAll()`.
 */
export async function getGrantedGenericOrigins(): Promise<string[]> {
  try {
    const ext = getExt();
    if (typeof ext.permissions?.getAll !== 'function') {
      return [];
    }
    const granted = await ext.permissions.getAll();
    return filterGenericOriginPatterns(granted.origins);
  } catch (err) {
    debug('Failed to list granted permissions:', err);
    return [];
  }
}

/**
 * Synchronizes dynamic MV3 MAIN/ISOLATED generic player scripts with currently granted site origins.
 */
export async function syncRegisteredGenericScripts(): Promise<string[]> {
  try {
    const ext = getExt();
    if (!ext.scripting) return [];

    const matches = await getGrantedGenericOrigins();
    let existing: chrome.scripting.RegisteredContentScript[] = [];
    try {
      existing = await ext.scripting.getRegisteredContentScripts({
        ids: [GENERIC_MAIN_SCRIPT_ID, GENERIC_ISOLATED_SCRIPT_ID],
      });
    } catch {
      existing = [];
    }

    const existingIds = new Set(existing.map((s) => s.id));
    if (matches.length === 0) {
      if (existing.length > 0) {
        await ext.scripting.unregisterContentScripts({
          ids: existing.map((s) => s.id),
        });
      }
      return [];
    }

    const desired: chrome.scripting.RegisteredContentScript[] = [
      {
        id: GENERIC_MAIN_SCRIPT_ID,
        matches,
        excludeMatches: [...YOUTUBE_ORIGIN_PATTERNS],
        js: [GENERIC_MAIN_SCRIPT_FILE],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: true,
      },
      {
        id: GENERIC_ISOLATED_SCRIPT_ID,
        matches,
        excludeMatches: [...YOUTUBE_ORIGIN_PATTERNS],
        js: [GENERIC_ISOLATED_SCRIPT_FILE],
        runAt: 'document_idle',
        allFrames: true,
        world: 'ISOLATED',
        persistAcrossSessions: true,
      },
    ];

    const toUpdate = desired.filter((script) => existingIds.has(script.id));
    const toRegister = desired.filter((script) => !existingIds.has(script.id));

    if (toUpdate.length > 0 && typeof ext.scripting.updateContentScripts === 'function') {
      await ext.scripting.updateContentScripts(toUpdate);
    }
    if (toRegister.length > 0 && typeof ext.scripting.registerContentScripts === 'function') {
      await ext.scripting.registerContentScripts(toRegister);
    }

    return matches;
  } catch (err) {
    debug('Failed to sync dynamic generic scripts:', err);
    return [];
  }
}

/**
 * Injects generic HTML5 MAIN and ISOLATED world scripts into an already-open tab.
 * Falls back cleanly to top frame if an unpermitted subframe rejects `allFrames: true`.
 */
export async function injectGenericScriptsIntoTab(tabId: number): Promise<void> {
  const ext = getExt();
  if (!ext.scripting?.executeScript) return;

  const steps: Array<{ file: string; world: chrome.scripting.ExecutionWorld }> = [
    { file: GENERIC_MAIN_SCRIPT_FILE, world: 'MAIN' },
    { file: GENERIC_ISOLATED_SCRIPT_FILE, world: 'ISOLATED' },
  ];

  for (const step of steps) {
    try {
      await ext.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: [step.file],
        world: step.world,
      });
    } catch {
      try {
        await ext.scripting.executeScript({
          target: { tabId },
          files: [step.file],
          world: step.world,
        });
      } catch (err) {
        debug(`Failed to inject ${step.file} into tab ${tabId}:`, err);
      }
    }
  }
}

/**
 * Injects generic scripts into all currently open tabs matching newly granted origin patterns.
 */
export async function injectGenericScriptsForOrigins(origins: readonly string[]): Promise<void> {
  const filtered = filterGenericOriginPatterns(origins);
  if (filtered.length === 0) return;

  try {
    const ext = getExt();
    const tabs = await ext.tabs.query({ url: filtered });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number' || !tab.url || isYouTubeUrl(tab.url)) continue;
      await injectGenericScriptsIntoTab(tab.id);
    }
  } catch (err) {
    debug('Failed injecting generic scripts into open tabs:', err);
  }
}

/**
 * Tears down active generic player controllers and resets toolbar badges across matching open tabs.
 */
export async function teardownGenericTabsForOrigins(origins: readonly string[]): Promise<void> {
  const filtered = filterGenericOriginPatterns(origins);
  if (filtered.length === 0) return;

  try {
    const ext = getExt();
    const tabs = await ext.tabs.query({ url: filtered });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number' || !tab.url || isYouTubeUrl(tab.url)) continue;
      try {
        await ext.tabs.sendMessage(tab.id, { type: 'TJ_TEARDOWN_GENERIC' });
      } catch {
        // Tab may not have active generic listener
      }
      try {
        await ext.action.setBadgeText({ tabId: tab.id, text: '' });
      } catch {
        // Ignore badge reset error on closed tab
      }
    }
  } catch (err) {
    debug('Failed tearing down generic tabs:', err);
  }
}

/**
 * Revokes an optional site origin permission, tears down open tabs, and unregisters scripts.
 */
export async function revokeSiteAccess(originPattern: string): Promise<boolean> {
  const normalized = normalizeGenericOriginPattern(originPattern);
  if (!normalized) return false;
  await teardownGenericTabsForOrigins([normalized]);
  const removed = await removeOriginPermission(normalized);
  await syncRegisteredGenericScripts();
  return removed;
}
