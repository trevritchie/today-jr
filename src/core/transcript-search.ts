import { formatClockRemaining } from './time-format';
import { TranscriptSearchHit, TranscriptSearchResult, TranscriptTimeline } from './types';

const CURLY_APOSTROPHE_RE = /[\u2018\u2019\u201B]/g;
const DASH_VARIANT_RE = /[\u2010-\u2015]/g;
const EDGE_PUNCT_RE = /^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu;
const INTERNAL_PUNCT_RE = /['-]/g;

interface IndexedTranscript {
  normWords: string[];
  compactWords: string[];
}

const indexedCache = new WeakMap<TranscriptTimeline, IndexedTranscript>();

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(CURLY_APOSTROPHE_RE, "'")
    .replace(DASH_VARIANT_RE, '-')
    .replace(EDGE_PUNCT_RE, '')
    .trim();
}

function stripInternalPunct(norm: string): string {
  return norm.replace(INTERNAL_PUNCT_RE, '');
}

function getIndexedTranscript(timeline: TranscriptTimeline): IndexedTranscript {
  const cached = indexedCache.get(timeline);
  if (cached) return cached;

  const normWords: string[] = [];
  const compactWords: string[] = [];
  for (const w of timeline.words) {
    const norm = normalizeToken(w.text);
    normWords.push(norm);
    compactWords.push(stripInternalPunct(norm));
  }
  const entry = { normWords, compactWords };
  indexedCache.set(timeline, entry);
  return entry;
}

/**
 * Extracts spoken words overlapping `[startSec, endSec]` for the Slow-Mo Recap caption peek.
 */
export function extractRecapSnippet(
  timeline: TranscriptTimeline | null,
  startSec: number,
  endSec: number,
  maxChars = 115,
): string | null {
  if (
    !timeline ||
    timeline.words.length === 0 ||
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    endSec <= startSec
  ) {
    return null;
  }

  const { words } = timeline;
  const winStart = Math.max(0, startSec - 0.2);
  const winEnd = endSec + 0.15;

  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (words[mid].endSec < winStart) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const collected: string[] = [];
  for (let i = lo; i < words.length; i += 1) {
    if (words[i].startSec > winEnd) break;
    const text = words[i].text.trim();
    if (text) collected.push(text);
  }

  const joined = collected.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return null;
  if (joined.length <= maxChars) return joined;

  const cut = joined.slice(0, Math.max(12, maxChars - 1));
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = lastSpace >= Math.floor(maxChars * 0.4) ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.trimEnd()}…`;
}

function matchesSingleTerm(
  normWord: string,
  compactWord: string,
  normQuery: string,
  compactQuery: string,
): boolean {
  if (!normWord || !normQuery) return false;
  if (compactQuery.length <= 2) {
    return normWord.startsWith(normQuery) || compactWord.startsWith(compactQuery);
  }
  return normWord.includes(normQuery) || compactWord.includes(compactQuery);
}

function matchesPhraseAt(
  timeline: TranscriptTimeline,
  indexed: IndexedTranscript,
  startIdx: number,
  qNorm: string[],
  qCompact: string[],
): boolean {
  const k = qNorm.length;
  if (startIdx + k > timeline.words.length) return false;

  if (k === 1) {
    return matchesSingleTerm(
      indexed.normWords[startIdx],
      indexed.compactWords[startIdx],
      qNorm[0],
      qCompact[0],
    );
  }

  for (let j = 0; j < k; j += 1) {
    const wIdx = startIdx + j;
    if (j > 0 && timeline.words[wIdx].startSec - timeline.words[wIdx - 1].endSec > 3.0) {
      return false;
    }
    const wordNorm = indexed.normWords[wIdx];
    const wordCompact = indexed.compactWords[wIdx];
    const termNorm = qNorm[j];
    const termCompact = qCompact[j];

    if (j === k - 1) {
      if (!wordNorm.startsWith(termNorm) && !wordCompact.startsWith(termCompact)) {
        return false;
      }
    } else if (wordNorm !== termNorm && wordCompact !== termCompact) {
      return false;
    }
  }
  return true;
}

function buildSearchHit(
  timeline: TranscriptTimeline,
  startIdx: number,
  termCount: number,
): TranscriptSearchHit {
  const { words } = timeline;
  const endIdx = startIdx + termCount - 1;

  let ctxStart = startIdx;
  for (let steps = 0; steps < 4 && ctxStart > 0; steps += 1) {
    if (words[ctxStart].startSec - words[ctxStart - 1].endSec > 2.5) break;
    ctxStart -= 1;
  }

  let ctxEnd = endIdx;
  for (let steps = 0; steps < 6 && ctxEnd + 1 < words.length; steps += 1) {
    if (words[ctxEnd + 1].startSec - words[ctxEnd].endSec > 2.5) break;
    ctxEnd += 1;
  }

  const beforeWords = words
    .slice(ctxStart, startIdx)
    .map((w) => w.text)
    .join(' ');
  const matchWords = words
    .slice(startIdx, endIdx + 1)
    .map((w) => w.text)
    .join(' ');
  const afterWords = words
    .slice(endIdx + 1, ctxEnd + 1)
    .map((w) => w.text)
    .join(' ');

  const before = beforeWords ? `${ctxStart > 0 ? '…' : ''}${beforeWords} ` : '';
  const after = afterWords ? ` ${afterWords}${ctxEnd < words.length - 1 ? '…' : ''}` : '';

  return {
    startSec: Number(words[startIdx].startSec.toFixed(2)),
    timestampLabel: formatClockRemaining(Math.floor(words[startIdx].startSec)),
    before,
    match: matchWords,
    after,
  };
}

/**
 * Searches English transcript words or multi-word phrases locally with prefix support on the
 * final term and deduplicated clickable context snippets.
 */
export function searchTranscript(
  timeline: TranscriptTimeline | null,
  rawQuery: string,
  maxResults = 40,
): TranscriptSearchResult {
  if (!timeline || timeline.words.length === 0) {
    return { totalMatches: 0, hits: [] };
  }

  const rawParts = rawQuery
    .trim()
    .split(/\s+/)
    .map((part) => normalizeToken(part))
    .filter(Boolean);

  if (rawParts.length === 0) {
    return { totalMatches: 0, hits: [] };
  }

  const qCompact = rawParts.map((t) => stripInternalPunct(t));
  const indexed = getIndexedTranscript(timeline);
  const { words } = timeline;
  const k = rawParts.length;

  let totalMatches = 0;
  let lastAcceptedSec = Number.NEGATIVE_INFINITY;
  const hits: TranscriptSearchHit[] = [];

  for (let i = 0; i <= words.length - k; i += 1) {
    if (!matchesPhraseAt(timeline, indexed, i, rawParts, qCompact)) continue;

    const hitStartSec = words[i].startSec;
    if (hitStartSec - lastAcceptedSec < 1.8) continue;
    lastAcceptedSec = hitStartSec;
    totalMatches += 1;

    if (hits.length < maxResults) {
      hits.push(buildSearchHit(timeline, i, k));
    }
  }

  return { totalMatches, hits };
}
