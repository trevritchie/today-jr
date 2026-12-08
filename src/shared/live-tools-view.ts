import { computeSuggestedFitChips } from '../core/target-time';
import { formatClockRemaining } from '../core/time-format';
import { FitToTimeResult, TranscriptSearchHit, TranscriptSearchResult } from '../core/types';

export interface SearchListClasses {
  emptyClass: string;
  hitClass: string;
  timeClass: string;
  textClass: string;
  markClass: string;
}

export interface DebouncedSearchController {
  schedule: (query: string) => void;
  runImmediate: (query: string) => Promise<void>;
  cancel: () => void;
}

/**
 * Sets or clears a live-tools Fit-to-Time note or error message with tone metadata.
 */
export function setLiveStatusNote(
  noteEl: HTMLElement,
  text: string,
  tone: 'error' | 'info' | '',
): void {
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

/**
 * Formats speed-cap clamping feedback for a Fit-to-Time solve result, or empty when exact.
 */
export function formatFitClampMessage(result: FitToTimeResult): string {
  if (result.clamped === 'fast') {
    return `Fastest at ${result.maxSpeed.toFixed(2)}× cap: ${formatClockRemaining(result.predictedRemainingWallSec)} left.`;
  }
  if (result.clamped === 'slow') {
    return `Slowest at ${result.minSpeed.toFixed(2)}× cap: ${formatClockRemaining(result.predictedRemainingWallSec)} left.`;
  }
  return '';
}

/**
 * Renders quick-pick Fit-to-Time chips when the remaining raw duration key changes.
 */
export function renderQuickFitChips(
  container: HTMLElement,
  rawRemainingSec: number,
  chipClass: string,
  lastChipsKey: string,
  onSelectSec: (targetSec: number) => void,
): string {
  const chips = computeSuggestedFitChips(rawRemainingSec);
  const nextKey = chips.map((c) => c.targetSec).join(',');
  if (nextKey === lastChipsKey) {
    return lastChipsKey;
  }

  container.replaceChildren();
  container.hidden = chips.length === 0;
  for (const chip of chips) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = chipClass;
    btn.textContent = chip.label;
    btn.addEventListener('click', () => {
      onSelectSec(chip.targetSec);
    });
    container.appendChild(btn);
  }
  return nextKey;
}

/**
 * Appends `before <mark>match</mark> after` nodes safely using `textContent` / `createTextNode`.
 */
export function appendHighlightedText(
  container: HTMLElement,
  hit: TranscriptSearchHit,
  markClass: string,
): void {
  if (hit.before) {
    container.appendChild(document.createTextNode(hit.before));
  }
  const mark = document.createElement('mark');
  mark.className = markClass;
  mark.textContent = hit.match;
  container.appendChild(mark);
  if (hit.after) {
    container.appendChild(document.createTextNode(hit.after));
  }
}

/**
 * Renders transcript search hits (or empty state) into both player-pill and toolbar-popup UIs.
 */
export function renderSearchHitList(params: {
  resultsEl: HTMLElement;
  countEl: HTMLElement;
  query: string;
  result: TranscriptSearchResult;
  classes: SearchListClasses;
  onSelectTime: (startSec: number) => void;
}): void {
  const { resultsEl, countEl, query, result, classes, onSelectTime } = params;
  const trimmed = query.trim();
  resultsEl.replaceChildren();

  if (!trimmed) {
    countEl.textContent = '';
    return;
  }

  if (result.totalMatches === 0) {
    countEl.textContent = '0';
    const empty = document.createElement('div');
    empty.className = classes.emptyClass;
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
    btn.className = classes.hitClass;
    btn.dataset.startSec = String(hit.startSec);

    const timeSpan = document.createElement('span');
    timeSpan.className = classes.timeClass;
    timeSpan.textContent = hit.timestampLabel;

    const textSpan = document.createElement('span');
    textSpan.className = classes.textClass;
    appendHighlightedText(textSpan, hit, classes.markClass);

    btn.append(timeSpan, textSpan);
    btn.addEventListener('click', () => {
      onSelectTime(hit.startSec);
    });
    resultsEl.appendChild(btn);
  }
}

/**
 * Creates a debounced transcript search controller with a monotonic sequence guard so stale
 * async replies or cleared inputs never clobber fresh search results.
 */
export function createDebouncedSearchController(options: {
  delayMs?: number;
  maxResults?: number;
  runSearch: (query: string, maxResults: number) => Promise<TranscriptSearchResult | null>;
  onResult: (query: string, result: TranscriptSearchResult) => void;
}): DebouncedSearchController {
  const { delayMs = 60, maxResults = 40, runSearch, onResult } = options;
  let timerId: number | null = null;
  let seq = 0;

  const cancel = () => {
    seq += 1;
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const runImmediate = async (query: string): Promise<void> => {
    const mySeq = ++seq;
    if (!query.trim()) {
      onResult(query, { totalMatches: 0, hits: [] });
      return;
    }
    const result = await runSearch(query, maxResults);
    if (mySeq !== seq || !result) {
      return;
    }
    onResult(query, result);
  };

  const schedule = (query: string) => {
    cancel();
    timerId = window.setTimeout(() => {
      timerId = null;
      void runImmediate(query);
    }, delayMs);
  };

  return { schedule, runImmediate, cancel };
}
