import { parseTargetTimeInput } from '../core/target-time';
import {
  ControllerStatus,
  DurationForecast,
  FitToTimeResult,
  TranscriptSearchResult,
} from '../core/types';
import { isForecastControllable } from '../core/ui-helpers';
import {
  createDebouncedSearchController,
  formatFitClampMessage,
  renderQuickFitChips,
  renderSearchHitList,
  setLiveStatusNote,
} from '../shared/live-tools-view';

export interface PillPanelCallbacks {
  onApplyFitToTime?: (targetRemainingSec: number) => FitToTimeResult | null;
  onClearFitToTime?: () => void;
  onSearchTranscript?: (query: string, maxResults?: number) => TranscriptSearchResult;
  onSeekToTime?: (timeSec: number) => boolean;
}

export interface PillPanelRefs {
  recapPeekEl: HTMLDivElement;
  recapPeekQuoteEl: HTMLSpanElement;
  fitToggleBtn: HTMLButtonElement;
  fitActiveChipBtn: HTMLButtonElement;
  fitPanelEl: HTMLDivElement;
  fitChipsEl: HTMLDivElement;
  fitInputEl: HTMLInputElement;
  fitNoteEl: HTMLParagraphElement;
  searchToggleBtn: HTMLButtonElement;
  searchPanelEl: HTMLDivElement;
  searchInputEl: HTMLInputElement;
  searchCountEl: HTMLSpanElement;
  searchResultsEl: HTMLDivElement;
  cancelPendingSearch: () => void;
}

export interface PillPanelHandlers {
  onToggleFit: () => void;
  onClearFit: () => void;
  onToggleSearch: () => void;
  onAfterFitApplied: (result: FitToTimeResult) => void;
}

const PILL_SEARCH_CLASSES = {
  emptyClass: 'tj-search-empty',
  hitClass: 'tj-search-hit',
  timeClass: 'tj-hit-time',
  textClass: 'tj-hit-text',
  markClass: 'tj-hit-mark',
};

export function renderFitClampNote(noteEl: HTMLParagraphElement, result: FitToTimeResult): void {
  const msg = formatFitClampMessage(result);
  setLiveStatusNote(noteEl, msg, msg ? 'info' : '');
}

/**
 * Builds popover DOM drawers for Recap Caption Peek, Fit-to-Time, and Live Transcript Search.
 */
export function buildPillPanelDom(
  callbacks: PillPanelCallbacks,
  handlers: PillPanelHandlers,
): PillPanelRefs {
  const recapPeekEl = document.createElement('div');
  recapPeekEl.className = 'tj-recap-peek';
  recapPeekEl.hidden = true;

  const recapLbl = document.createElement('span');
  recapLbl.className = 'tj-recap-peek-lbl';
  recapLbl.textContent = '↺ What they said';

  const recapPeekQuoteEl = document.createElement('span');
  recapPeekQuoteEl.className = 'tj-recap-peek-quote';
  recapPeekEl.append(recapLbl, recapPeekQuoteEl);

  const fitToggleBtn = document.createElement('button');
  fitToggleBtn.type = 'button';
  fitToggleBtn.className = 'tj-mini-btn tj-fit-toggle-btn';
  fitToggleBtn.textContent = 'Fit';
  fitToggleBtn.title = 'Pace this video to finish by a target duration or clock time';
  fitToggleBtn.setAttribute('aria-expanded', 'false');
  fitToggleBtn.hidden = true;
  fitToggleBtn.addEventListener('click', () => {
    handlers.onToggleFit();
  });

  const fitActiveChipBtn = document.createElement('button');
  fitActiveChipBtn.type = 'button';
  fitActiveChipBtn.className = 'tj-fit-active-chip';
  fitActiveChipBtn.title = 'Clear per-video Fit target and restore saved WPM';
  fitActiveChipBtn.hidden = true;
  fitActiveChipBtn.addEventListener('click', () => {
    handlers.onClearFit();
  });

  const fitPanelEl = document.createElement('div');
  fitPanelEl.className = 'tj-subpanel tj-fit-panel';
  fitPanelEl.hidden = true;

  const fitChipsEl = document.createElement('div');
  fitChipsEl.className = 'tj-fit-chips';
  fitChipsEl.setAttribute('role', 'group');
  fitChipsEl.setAttribute('aria-label', 'Suggested finish targets');

  const fitFormEl = document.createElement('form');
  fitFormEl.className = 'tj-fit-form';
  fitFormEl.noValidate = true;

  const fitInputEl = document.createElement('input');
  fitInputEl.type = 'text';
  fitInputEl.className = 'tj-text-input';
  fitInputEl.placeholder = '12m, 12:30, or 3:30pm';
  fitInputEl.setAttribute('aria-label', 'Target duration or finish time');

  const fitApplyBtn = document.createElement('button');
  fitApplyBtn.type = 'submit';
  fitApplyBtn.className = 'tj-apply-btn';
  fitApplyBtn.textContent = 'Fit';

  fitFormEl.append(fitInputEl, fitApplyBtn);

  const fitNoteEl = document.createElement('p');
  fitNoteEl.className = 'tj-panel-note';
  fitNoteEl.setAttribute('role', 'status');
  fitNoteEl.setAttribute('aria-live', 'polite');
  fitNoteEl.hidden = true;

  fitFormEl.addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const parsed = parseTargetTimeInput(fitInputEl.value);
    if (!parsed.ok) {
      setLiveStatusNote(fitNoteEl, parsed.error, 'error');
      return;
    }
    const solved = callbacks.onApplyFitToTime?.(parsed.targetRemainingSec) ?? null;
    if (!solved) {
      setLiveStatusNote(fitNoteEl, 'Play a captioned video to fit target time.', 'error');
      return;
    }
    renderFitClampNote(fitNoteEl, solved);
    handlers.onAfterFitApplied(solved);
  });

  fitPanelEl.append(fitChipsEl, fitFormEl, fitNoteEl);

  const searchToggleBtn = document.createElement('button');
  searchToggleBtn.type = 'button';
  searchToggleBtn.className = 'tj-btn tj-search-toggle-btn';
  searchToggleBtn.textContent = 'Search';
  searchToggleBtn.title = 'Search spoken words in transcript and jump to timestamp';
  searchToggleBtn.setAttribute('aria-label', 'Search spoken words in transcript');
  searchToggleBtn.setAttribute('aria-expanded', 'false');
  searchToggleBtn.hidden = true;
  searchToggleBtn.addEventListener('click', () => {
    handlers.onToggleSearch();
  });

  const searchPanelEl = document.createElement('div');
  searchPanelEl.className = 'tj-subpanel tj-search-panel';
  searchPanelEl.hidden = true;

  const searchHead = document.createElement('div');
  searchHead.className = 'tj-search-head';

  const searchInputEl = document.createElement('input');
  searchInputEl.type = 'search';
  searchInputEl.className = 'tj-text-input';
  searchInputEl.placeholder = 'Search spoken words...';
  searchInputEl.setAttribute('aria-label', 'Search video transcript');

  const searchCountEl = document.createElement('span');
  searchCountEl.className = 'tj-search-count';
  searchHead.append(searchInputEl, searchCountEl);

  const searchResultsEl = document.createElement('div');
  searchResultsEl.className = 'tj-search-results';
  searchResultsEl.setAttribute('aria-label', 'Transcript search results');

  const searchController = createDebouncedSearchController({
    delayMs: 60,
    maxResults: 40,
    runSearch: async (query, maxResults) =>
      callbacks.onSearchTranscript?.(query, maxResults) ?? { totalMatches: 0, hits: [] },
    onResult: (query, result) => {
      renderSearchHitList({
        resultsEl: searchResultsEl,
        countEl: searchCountEl,
        query,
        result,
        classes: PILL_SEARCH_CLASSES,
        onSelectTime: (sec) => {
          callbacks.onSeekToTime?.(sec);
        },
      });
    },
  });

  searchInputEl.addEventListener('input', () => {
    searchController.schedule(searchInputEl.value);
  });

  searchInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstHit = searchResultsEl.querySelector('.tj-search-hit') as HTMLButtonElement | null;
      if (firstHit) {
        firstHit.click();
      } else {
        void (async () => {
          await searchController.runImmediate(searchInputEl.value);
          (searchResultsEl.querySelector('.tj-search-hit') as HTMLButtonElement | null)?.click();
        })();
      }
    }
  });

  searchPanelEl.append(searchHead, searchResultsEl);

  return {
    recapPeekEl,
    recapPeekQuoteEl,
    fitToggleBtn,
    fitActiveChipBtn,
    fitPanelEl,
    fitChipsEl,
    fitInputEl,
    fitNoteEl,
    searchToggleBtn,
    searchPanelEl,
    searchInputEl,
    searchCountEl,
    searchResultsEl,
    cancelPendingSearch: () => searchController.cancel(),
  };
}

export function syncPillPanelState(params: {
  refs: PillPanelRefs;
  enabled: boolean;
  status: ControllerStatus;
  hasCaptions: boolean;
  forecast: DurationForecast | null;
  videoTargetWpmOverride: number | null;
  recapSnippet: string | null;
  fitOpen: boolean;
  searchOpen: boolean;
  lastChipsKey: string;
  onSelectFitChip: (targetSec: number) => void;
}): string {
  const {
    refs,
    enabled,
    status,
    hasCaptions,
    forecast,
    videoTargetWpmOverride,
    recapSnippet,
    fitOpen,
    searchOpen,
    lastChipsKey,
    onSelectFitChip,
  } = params;

  const isControllable = hasCaptions && isForecastControllable(enabled, status);

  if (status === 'slow_recap' && recapSnippet) {
    refs.recapPeekEl.hidden = false;
    refs.recapPeekQuoteEl.textContent = `“${recapSnippet}”`;
  } else {
    refs.recapPeekEl.hidden = true;
    refs.recapPeekQuoteEl.textContent = '';
  }

  const showFitActive = isControllable && videoTargetWpmOverride !== null;
  refs.fitActiveChipBtn.hidden = !showFitActive;
  if (showFitActive && videoTargetWpmOverride !== null) {
    refs.fitActiveChipBtn.textContent = `Fit · ${videoTargetWpmOverride} wpm ×`;
    refs.fitActiveChipBtn.setAttribute(
      'aria-label',
      `Clear Fit override of ${videoTargetWpmOverride} words per minute`,
    );
  }

  refs.fitToggleBtn.hidden = !isControllable;
  refs.fitToggleBtn.setAttribute('aria-expanded', fitOpen && isControllable ? 'true' : 'false');
  refs.fitPanelEl.hidden = !(fitOpen && isControllable);

  let nextChipsKey = lastChipsKey;
  if (fitOpen && isControllable && forecast) {
    nextChipsKey = renderQuickFitChips(
      refs.fitChipsEl,
      forecast.rawRemainingSec,
      'tj-chip-btn',
      lastChipsKey,
      onSelectFitChip,
    );
  }

  refs.searchToggleBtn.hidden = !hasCaptions;
  refs.searchToggleBtn.setAttribute('aria-expanded', searchOpen && hasCaptions ? 'true' : 'false');
  refs.searchPanelEl.hidden = !(searchOpen && hasCaptions);

  return nextChipsKey;
}
