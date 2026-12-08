import { parseTargetTimeInput } from '../core/target-time';
import {
  FitToTimeResult,
  RuntimeMessage,
  TranscriptSearchResult,
  VideoTelemetry,
} from '../core/types';
import { isForecastControllable } from '../core/ui-helpers';
import { getExt } from '../shared/browser-api';
import {
  createDebouncedSearchController,
  formatFitClampMessage,
  renderQuickFitChips,
  renderSearchHitList,
  setLiveStatusNote,
} from '../shared/live-tools-view';
import { PopupElements } from './dom';

export interface PopupLiveToolsController {
  syncTelemetry: (telemetry: VideoTelemetry | null, activeTabId: number | null) => void;
  dispose: () => void;
}

const POPUP_SEARCH_CLASSES = {
  emptyClass: 'popup-search-empty',
  hitClass: 'popup-search-hit',
  timeClass: 'popup-hit-time',
  textClass: 'popup-hit-text',
  markClass: 'popup-hit-mark',
};

/**
 * Wires per-video Fit-to-Time and Transcript Search panels inside the toolbar popup.
 */
export function createPopupLiveTools(
  els: PopupElements,
  onTelemetryUpdated: (telemetry: VideoTelemetry) => void,
): PopupLiveToolsController {
  let fitOpen = false;
  let searchOpen = false;
  let lastVideoKey = '';
  let lastChipsKey = '';
  let currentTabId: number | null = null;
  let lastTelemetry: VideoTelemetry | null = null;

  async function sendTabMessage<T>(message: RuntimeMessage): Promise<T | null> {
    if (currentTabId === null) return null;
    try {
      return (await getExt().tabs.sendMessage(currentTabId, message)) as T;
    } catch {
      return null;
    }
  }

  const searchController = createDebouncedSearchController({
    delayMs: 60,
    maxResults: 40,
    runSearch: async (query, maxResults) => {
      const res = await sendTabMessage<{ result?: TranscriptSearchResult }>({
        type: 'TJ_SEARCH_TRANSCRIPT',
        query,
        maxResults,
      });
      return res?.result ?? null;
    },
    onResult: (query, result) => {
      renderSearchHitList({
        resultsEl: els.popupSearchResults,
        countEl: els.popupSearchCount,
        query,
        result,
        classes: POPUP_SEARCH_CLASSES,
        onSelectTime: (startSec) => {
          void (async () => {
            const res = await sendTabMessage<{ ok?: boolean; telemetry?: VideoTelemetry }>({
              type: 'TJ_SEEK_VIDEO',
              timeSec: startSec,
            });
            if (res?.telemetry) onTelemetryUpdated(res.telemetry);
          })();
        },
      });
    },
  });

  function renderPanelVisibility(): void {
    const telemetry = lastTelemetry;
    const hasCaptions = Boolean(telemetry?.videoId && telemetry.hasCaptions);
    const fitAllowed = Boolean(hasCaptions && isForecastControllable(true, telemetry?.status));

    if (telemetry?.status === 'slow_recap' && telemetry.recapSnippet) {
      els.liveRecapPeek.hidden = false;
      els.liveRecapQuote.textContent = `“${telemetry.recapSnippet}”`;
    } else {
      els.liveRecapPeek.hidden = true;
      els.liveRecapQuote.textContent = '';
    }

    els.liveToolsBar.hidden = !hasCaptions;
    els.toggleFitPanelBtn.hidden = !fitAllowed;
    els.toggleFitPanelBtn.setAttribute('aria-expanded', fitOpen && fitAllowed ? 'true' : 'false');

    const activeOverride = telemetry?.videoTargetWpmOverride;
    if (fitAllowed && activeOverride != null) {
      els.clearFitBtn.hidden = false;
      els.clearFitBtn.textContent = `Fit · ${activeOverride} wpm ×`;
      els.clearFitBtn.setAttribute(
        'aria-label',
        `Clear per-video Fit target of ${activeOverride} words per minute`,
      );
    } else {
      els.clearFitBtn.hidden = true;
    }

    els.popupFitPanel.hidden = !(fitOpen && fitAllowed);
    if (fitOpen && fitAllowed && telemetry?.forecast) {
      lastChipsKey = renderQuickFitChips(
        els.popupFitChips,
        telemetry.forecast.rawRemainingSec,
        'popup-fit-chip',
        lastChipsKey,
        (targetSec) => {
          void applyFitSeconds(targetSec);
        },
      );
    }

    els.toggleSearchPanelBtn.hidden = !hasCaptions;
    els.toggleSearchPanelBtn.setAttribute(
      'aria-expanded',
      searchOpen && hasCaptions ? 'true' : 'false',
    );
    els.popupSearchPanel.hidden = !(searchOpen && hasCaptions);
  }

  async function applyFitSeconds(targetRemainingSec: number): Promise<void> {
    const res = await sendTabMessage<{
      ok?: boolean;
      fitResult?: FitToTimeResult | null;
      telemetry?: VideoTelemetry;
    }>({ type: 'TJ_FIT_TO_TIME', targetRemainingSec });

    if (!res?.ok || !res.fitResult) {
      setLiveStatusNote(els.popupFitStatus, 'Play a captioned video to fit target time.', 'error');
      return;
    }

    const clampMsg = formatFitClampMessage(res.fitResult);
    setLiveStatusNote(els.popupFitStatus, clampMsg, clampMsg ? 'info' : '');
    if (!clampMsg) {
      fitOpen = false;
    }

    if (res.telemetry) {
      onTelemetryUpdated(res.telemetry);
    } else {
      renderPanelVisibility();
    }
  }

  els.toggleFitPanelBtn.addEventListener('click', () => {
    fitOpen = !fitOpen;
    if (fitOpen) searchOpen = false;
    renderPanelVisibility();
    if (fitOpen) els.popupFitInput.focus();
  });

  els.clearFitBtn.addEventListener('click', () => {
    setLiveStatusNote(els.popupFitStatus, '', '');
    fitOpen = false;
    void (async () => {
      const res = await sendTabMessage<{ telemetry?: VideoTelemetry }>({
        type: 'TJ_CLEAR_FIT_TO_TIME',
      });
      if (res?.telemetry) onTelemetryUpdated(res.telemetry);
    })();
  });

  els.popupFitForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseTargetTimeInput(els.popupFitInput.value);
    if (!parsed.ok) {
      setLiveStatusNote(els.popupFitStatus, parsed.error, 'error');
      return;
    }
    void applyFitSeconds(parsed.targetRemainingSec);
  });

  els.toggleSearchPanelBtn.addEventListener('click', () => {
    searchOpen = !searchOpen;
    if (searchOpen) fitOpen = false;
    renderPanelVisibility();
    if (searchOpen) els.popupSearchInput.focus();
  });

  els.popupSearchInput.addEventListener('input', () => {
    searchController.schedule(els.popupSearchInput.value);
  });

  els.popupSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstHit = els.popupSearchResults.querySelector(
        '.popup-search-hit',
      ) as HTMLButtonElement | null;
      if (firstHit) {
        firstHit.click();
      } else {
        void (async () => {
          await searchController.runImmediate(els.popupSearchInput.value);
          (
            els.popupSearchResults.querySelector('.popup-search-hit') as HTMLButtonElement | null
          )?.click();
        })();
      }
    }
  });

  return {
    syncTelemetry(telemetry: VideoTelemetry | null, activeTabId: number | null): void {
      currentTabId = activeTabId;
      lastTelemetry = telemetry;
      const nextKey = telemetry?.videoId ?? '';
      if (nextKey !== lastVideoKey) {
        lastVideoKey = nextKey;
        fitOpen = false;
        searchOpen = false;
        lastChipsKey = '';
        searchController.cancel();
        els.popupFitInput.value = '';
        els.popupSearchInput.value = '';
        els.popupSearchCount.textContent = '';
        els.popupSearchResults.replaceChildren();
        setLiveStatusNote(els.popupFitStatus, '', '');
      }
      renderPanelVisibility();
    },
    dispose(): void {
      searchController.cancel();
    },
  };
}
