import { getExt } from './browser-api';

/**
 * Subscribes to `storage.onChanged` events matching `matchesChange`, reloading latest data
 * with out-of-order async sequence protection and clean teardown on unsubscribe.
 */
export function createStorageChangeSubscription<T>(
  matchesChange: (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => boolean,
  loadLatest: () => Promise<T>,
  callback: (value: T) => void,
): () => void {
  let active = true;
  let seq = 0;

  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (!active || !matchesChange(changes, areaName)) return;

    const mySeq = ++seq;
    void (async () => {
      const next = await loadLatest();
      if (!active || mySeq !== seq) return;
      callback(next);
    })();
  };

  const storage = getExt().storage;
  storage.onChanged.addListener(listener);
  return () => {
    active = false;
    try {
      storage.onChanged.removeListener(listener);
    } catch {
      // Context invalidated
    }
  };
}
