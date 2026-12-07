import { formatClockRemaining } from '../core/duration-predictor';
import { computeSuggestedFitChips, parseTargetTimeInput } from '../core/target-time';
import {
  FitToTimeResult,
  RuntimeMessage,
  TranscriptSearchHit,
  TranscriptSearchResult,
  VideoTelemetry,
} from '../core/types';
import { getExt } from '../shared/browser-api';
import { PopupElements } from './dom';

export interface PopupLiveToolsController {
  syncTelemetry: (telemetry: VideoTelemetry | null, activeTabId: number | null) => void;
  dispose: () => void;
}

function appendHitSegments(container: HTMLElement, hit: TranscriptSearchHit): void {
  if (hit.before) {
    container.appendChild(document.createTextNode(hit.before));
  }
  const mark = document.createElement('mark');
  mark.className = 'popup-hit-mark';
  mark.textContent = hit.match;
  container.appendChild(mark);
  if (hit.after) {
    container.appendChild(document.createTextNode(hit.after));
  }
}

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
  let searchTimer: number | null = null;

  function setStatus(text: string, tone: 'error' | 'info' | ''): void {
    if (!text) {
      els.popupFitStatus.hidden = true;
      els.popupFitStatus.textContent = '';
      delete els.popupFitStatus.dataset.tone;
      return;
    }
    els.popupFitStatus.hidden = false;
    els.popupFitStatus.textContent = text;
    if (tone) {
      els.popupFitStatus.dataset.tone = tone;
    } else {
      delete els.popupFitStatus.dataset.tone;
    }
  }

  async function sendTabMessage<T>(message: RuntimeMessage): Promise<T | null> {
    if (currentTabId === null) return null;
    try {
      return (await getExt().tabs.sendMessage(currentTabId, message)) as T;
    } catch {
      return null;
    }
  }

  function renderPanelVisibility(): void {
    const telemetry = lastTelemetry;
    const hasCaptions = Boolean(telemetry?.videoId && telemetry.hasCaptions);
    const fitAllowed = Boolean(
      hasCaptions &&
      telemetry?.status !== 'disabled' &&
      telemetry?.status !== 'channel_ignored' &&
      telemetry?.status !== 'category_ignored' &&
      telemetry?.status !== 'music_bypass' &&
      telemetry?.status !== 'ad_bypass',
    );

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
      const chips = computeSuggestedFitChips(telemetry.forecast.rawRemainingSec);
      const nextKey = chips.map((c) => c.targetSec).join(',');
      if (nextKey !== lastChipsKey) {
        lastChipsKey = nextKey;
        els.popupFitChips.replaceChildren();
        els.popupFitChips.hidden = chips.length === 0;
        for (const chip of chips) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'popup-fit-chip';
          btn.textContent = chip.label;
          btn.addEventListener('click', () => {
            void applyFitSeconds(chip.targetSec);
          });
          els.popupFitChips.appendChild(btn);
        }
      }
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
      setStatus('Play a captioned video to fit target time.', 'error');
      return;
    }

    if (res.fitResult.clamped === 'fast') {
      setStatus(
        `Fastest at ${res.fitResult.maxSpeed.toFixed(2)}× cap: ${formatClockRemaining(res.fitResult.predictedRemainingWallSec)} left.`,
        'info',
      );
    } else if (res.fitResult.clamped === 'slow') {
      setStatus(
        `Slowest at ${res.fitResult.minSpeed.toFixed(2)}× cap: ${formatClockRemaining(res.fitResult.predictedRemainingWallSec)} left.`,
        'info',
      );
    } else {
      setStatus('', '');
      fitOpen = false;
    }

    if (res.telemetry) {
      onTelemetryUpdated(res.telemetry);
    } else {
      renderPanelVisibility();
    }
  }

  function renderSearchHits(query: string, result: TranscriptSearchResult): void {
    const trimmed = query.trim();
    els.popupSearchResults.replaceChildren();

    if (!trimmed) {
      els.popupSearchCount.textContent = '';
      return;
    }

    if (result.totalMatches === 0) {
      els.popupSearchCount.textContent = '0';
      const empty = document.createElement('div');
      empty.className = 'popup-search-empty';
      empty.textContent = 'No matching spoken words found.';
      els.popupSearchResults.appendChild(empty);
      return;
    }

    els.popupSearchCount.textContent =
      result.totalMatches > result.hits.length
        ? `${result.hits.length}/${result.totalMatches}`
        : String(result.totalMatches);

    for (const hit of result.hits) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'popup-search-hit';
      btn.dataset.startSec = String(hit.startSec);

      const timeEl = document.createElement('span');
      timeEl.className = 'popup-hit-time';
      timeEl.textContent = hit.timestampLabel;

      const textEl = document.createElement('span');
      textEl.className = 'popup-hit-text';
      appendHitSegments(textEl, hit);

      btn.append(timeEl, textEl);
      btn.addEventListener('click', () => {
        void (async () => {
          const res = await sendTabMessage<{ ok?: boolean; telemetry?: VideoTelemetry }>({
            type: 'TJ_SEEK_VIDEO',
            timeSec: hit.startSec,
          });
          if (res?.telemetry) onTelemetryUpdated(res.telemetry);
        })();
      });
      els.popupSearchResults.appendChild(btn);
    }
  }

  async function runLiveSearch(query: string): Promise<void> {
    if (!query.trim()) {
      renderSearchHits(query, { totalMatches: 0, hits: [] });
      return;
    }
    const res = await sendTabMessage<{ result?: TranscriptSearchResult }>({
      type: 'TJ_SEARCH_TRANSCRIPT',
      query,
      maxResults: 40,
    });
    if (res?.result) {
      renderSearchHits(query, res.result);
    }
  }

  els.toggleFitPanelBtn.addEventListener('click', () => {
    fitOpen = !fitOpen;
    if (fitOpen) searchOpen = false;
    renderPanelVisibility();
    if (fitOpen) els.popupFitInput.focus();
  });

  els.clearFitBtn.addEventListener('click', () => {
    setStatus('', '');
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
      setStatus(parsed.error, 'error');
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
    if (searchTimer !== null) window.clearTimeout(searchTimer);
    const query = els.popupSearchInput.value;
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      void runLiveSearch(query);
    }, 60);
  });

  els.popupSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstHit = els.popupSearchResults.querySelector(
        '.popup-search-hit',
      ) as HTMLButtonElement | null;
      firstHit?.click();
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
        els.popupFitInput.value = '';
        els.popupSearchInput.value = '';
        els.popupSearchCount.textContent = '';
        els.popupSearchResults.replaceChildren();
        setStatus('', '');
      }
      renderPanelVisibility();
    },
    dispose(): void {
      if (searchTimer !== null) {
        window.clearTimeout(searchTimer);
        searchTimer = null;
      }
    },
  };
}
