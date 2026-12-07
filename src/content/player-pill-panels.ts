import { formatClockRemaining } from '../core/duration-predictor';
import { computeSuggestedFitChips, parseTargetTimeInput } from '../core/target-time';
import {
  ControllerStatus,
  DurationForecast,
  FitToTimeResult,
  TargetTimeClamp,
  TranscriptSearchHit,
  TranscriptSearchResult,
} from '../core/types';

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
  fitFormEl: HTMLFormElement;
  fitInputEl: HTMLInputElement;
  fitNoteEl: HTMLParagraphElement;
  searchToggleBtn: HTMLButtonElement;
  searchPanelEl: HTMLDivElement;
  searchInputEl: HTMLInputElement;
  searchCountEl: HTMLSpanElement;
  searchResultsEl: HTMLDivElement;
}

export interface PillPanelHandlers {
  onToggleFit: () => void;
  onToggleSearch: () => void;
  onAfterFitApplied: (result: FitToTimeResult) => void;
}

function setNote(noteEl: HTMLParagraphElement, text: string, tone: 'error' | 'info' | ''): void {
  if (!text) {
    noteEl.hidden = true;
    noteEl.textContent = '';
    delete noteEl.dataset.tone;
    return;
  }
  noteEl.hidden = false;
  noteEl.textContent = text;
  if (tone) {
    noteEl.dataset.tone = tone;
  } else {
    delete noteEl.dataset.tone;
  }
}

export function renderFitClampNote(noteEl: HTMLParagraphElement, result: FitToTimeResult): void {
  if (result.clamped === 'fast') {
    setNote(
      noteEl,
      `Fastest at ${result.maxSpeed.toFixed(2)}× cap: ${formatClockRemaining(result.predictedRemainingWallSec)} left.`,
      'info',
    );
  } else if (result.clamped === 'slow') {
    setNote(
      noteEl,
      `Slowest at ${result.minSpeed.toFixed(2)}× cap: ${formatClockRemaining(result.predictedRemainingWallSec)} left.`,
      'info',
    );
  } else {
    setNote(noteEl, '', '');
  }
}

export function appendHitTextNodes(container: HTMLElement, hit: TranscriptSearchHit): void {
  if (hit.before) {
    container.appendChild(document.createTextNode(hit.before));
  }
  const mark = document.createElement('mark');
  mark.className = 'tj-hit-mark';
  mark.textContent = hit.match;
  container.appendChild(mark);
  if (hit.after) {
    container.appendChild(document.createTextNode(hit.after));
  }
}

export function renderTranscriptHitButtons(
  resultsEl: HTMLDivElement,
  countEl: HTMLSpanElement,
  query: string,
  result: TranscriptSearchResult,
  onSelectTime: (startSec: number) => void,
): void {
  const trimmed = query.trim();
  resultsEl.replaceChildren();

  if (!trimmed) {
    countEl.textContent = '';
    return;
  }

  if (result.totalMatches === 0) {
    countEl.textContent = '0';
    const empty = document.createElement('div');
    empty.className = 'tj-search-empty';
    empty.textContent = 'No matching spoken words found.';
    resultsEl.appendChild(empty);
    return;
  }

  countEl.textContent =
    result.totalMatches > result.hits.length
      ? `${result.hits.length}/${result.totalMatches}`
      : String(result.totalMatches);

  for (const hit of result.hits) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tj-search-hit';
    btn.dataset.startSec = String(hit.startSec);

    const timeSpan = document.createElement('span');
    timeSpan.className = 'tj-hit-time';
    timeSpan.textContent = hit.timestampLabel;

    const textSpan = document.createElement('span');
    textSpan.className = 'tj-hit-text';
    appendHitTextNodes(textSpan, hit);

    btn.append(timeSpan, textSpan);
    btn.addEventListener('click', () => {
      onSelectTime(hit.startSec);
    });
    resultsEl.appendChild(btn);
  }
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
    callbacks.onClearFitToTime?.();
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
      setNote(fitNoteEl, parsed.error, 'error');
      return;
    }
    const solved = callbacks.onApplyFitToTime?.(parsed.targetRemainingSec) ?? null;
    if (!solved) {
      setNote(fitNoteEl, 'Play a captioned video to fit target time.', 'error');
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

  searchInputEl.addEventListener('input', () => {
    const result = callbacks.onSearchTranscript?.(searchInputEl.value, 30) ?? {
      totalMatches: 0,
      hits: [],
    };
    renderTranscriptHitButtons(
      searchResultsEl,
      searchCountEl,
      searchInputEl.value,
      result,
      (sec) => {
        callbacks.onSeekToTime?.(sec);
      },
    );
  });

  searchInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstHit = searchResultsEl.querySelector('.tj-search-hit') as HTMLButtonElement | null;
      firstHit?.click();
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
    fitFormEl,
    fitInputEl,
    fitNoteEl,
    searchToggleBtn,
    searchPanelEl,
    searchInputEl,
    searchCountEl,
    searchResultsEl,
  };
}

export function syncPillPanelState(params: {
  refs: PillPanelRefs;
  enabled: boolean;
  status: ControllerStatus;
  hasCaptions: boolean;
  forecast: DurationForecast | null;
  videoTargetWpmOverride: number | null;
  fitClamped: TargetTimeClamp;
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

  const isControllable =
    enabled &&
    hasCaptions &&
    status !== 'disabled' &&
    status !== 'channel_ignored' &&
    status !== 'category_ignored' &&
    status !== 'music_bypass' &&
    status !== 'ad_bypass';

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

  refs.fitToggleBtn.hidden = !isControllable || showFitActive;
  refs.fitToggleBtn.setAttribute('aria-expanded', fitOpen && isControllable ? 'true' : 'false');
  refs.fitPanelEl.hidden = !(fitOpen && isControllable);

  let nextChipsKey = lastChipsKey;
  if (fitOpen && isControllable && forecast) {
    const chips = computeSuggestedFitChips(forecast.rawRemainingSec);
    nextChipsKey = chips.map((c) => c.targetSec).join(',');
    if (nextChipsKey !== lastChipsKey) {
      refs.fitChipsEl.replaceChildren();
      refs.fitChipsEl.hidden = chips.length === 0;
      for (const chip of chips) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tj-chip-btn';
        btn.textContent = chip.label;
        btn.addEventListener('click', () => {
          onSelectFitChip(chip.targetSec);
        });
        refs.fitChipsEl.appendChild(btn);
      }
    }
  }

  refs.searchToggleBtn.hidden = !hasCaptions;
  refs.searchToggleBtn.setAttribute('aria-expanded', searchOpen && hasCaptions ? 'true' : 'false');
  refs.searchPanelEl.hidden = !(searchOpen && hasCaptions);

  return nextChipsKey;
}
