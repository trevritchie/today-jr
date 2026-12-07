import {
  appendPhraseCueWords,
  buildTimelineFromRawWords,
  computeEffectiveWordWeight,
  detectNonSpeechKind,
  extractSpokenWords,
  ParseTranscriptMeta,
  RawWordInput,
} from './transcript-parser';
import { clamp, NonSpeechSpan, TranscriptTimeline } from './types';

export interface CueLike {
  startTime: number;
  endTime: number;
  text: string;
}

const VTT_INLINE_TIMESTAMP_RE = /<((?:\d+:)?[0-5]?\d:[0-5]?\d(?:[.,]\d{1,3})?)>/g;
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function normalizeNewlines(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    if (code.startsWith('#')) {
      const cp = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? full;
  });
}

/**
 * Strips WebVTT, SRT, SSA/ASS, and TTML markup while preserving spoken whitespace cleanly.
 */
export function stripSubtitleMarkup(text: string): string {
  const withoutTags = text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\{\\?[^}]+\}/g, ' ')
    .replace(VTT_INLINE_TIMESTAMP_RE, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

/**
 * Parses WebVTT, SRT, or TTML timestamps into seconds (`HH:MM:SS.mmm`, `MM:SS.mmm`, `12.5s`, `t`).
 */
export function parseSubtitleTimestamp(raw: string, tickRate = 10_000_000): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const msMatch = /^(\d+(?:\.\d+)?)ms$/i.exec(trimmed);
  if (msMatch) {
    return Number(msMatch[1]) / 1000;
  }

  const secMatch = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (secMatch) {
    return Number(secMatch[1]);
  }

  const tickMatch = /^(\d+(?:\.\d+)?)t$/i.exec(trimmed);
  if (tickMatch && tickRate > 0) {
    return Number(tickMatch[1]) / tickRate;
  }

  const hmsMatch = /^(\d+):([0-5]?\d):([0-5]?\d)(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (hmsMatch) {
    const hours = Number(hmsMatch[1]);
    const mins = Number(hmsMatch[2]);
    const secs = Number(hmsMatch[3]);
    const ms = hmsMatch[4] ? Number(hmsMatch[4].padEnd(3, '0')) : 0;
    return hours * 3600 + mins * 60 + secs + ms / 1000;
  }

  const msClockMatch = /^(\d+):([0-5]?\d)(?:[.,](\d{1,3}))?$/.exec(trimmed);
  if (msClockMatch) {
    const mins = Number(msClockMatch[1]);
    const secs = Number(msClockMatch[2]);
    const ms = msClockMatch[3] ? Number(msClockMatch[3].padEnd(3, '0')) : 0;
    return mins * 60 + secs + ms / 1000;
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) ? val : null;
  }

  return null;
}

function parseArrowTimingLine(line: string): { startSec: number; endSec: number } | null {
  const arrowIdx = line.indexOf('-->');
  if (arrowIdx === -1) return null;

  const startRaw = line.slice(0, arrowIdx).trim();
  const afterArrow = line.slice(arrowIdx + 3).trim();
  const endRaw = afterArrow.split(/\s+/)[0] ?? '';

  const startSec = parseSubtitleTimestamp(startRaw);
  const endSec = parseSubtitleTimestamp(endRaw);
  if (startSec === null || endSec === null || endSec <= startSec) {
    return null;
  }
  return { startSec, endSec };
}

function appendWebVttKaraokeCue(
  rawWords: RawWordInput[],
  rawSpans: NonSpeechSpan[],
  startSec: number,
  endSec: number,
  cueBody: string,
): boolean {
  VTT_INLINE_TIMESTAMP_RE.lastIndex = 0;
  const matches = Array.from(cueBody.matchAll(VTT_INLINE_TIMESTAMP_RE));
  if (matches.length === 0) return false;

  const cleanFullText = stripSubtitleMarkup(cueBody);
  const nonSpeechKind = detectNonSpeechKind(cleanFullText);
  if (nonSpeechKind) {
    rawSpans.push({
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      kind: nonSpeechKind,
    });
  }

  const slots: Array<{ words: string[]; startSec: number }> = [];
  let cursor = 0;
  let currentSlotStart = startSec;

  for (const match of matches) {
    const matchIdx = match.index ?? 0;
    const chunkText = stripSubtitleMarkup(cueBody.slice(cursor, matchIdx));
    const words = extractSpokenWords(chunkText);
    if (words.length > 0) {
      slots.push({ words, startSec: currentSlotStart });
    }
    const parsedTag = parseSubtitleTimestamp(match[1]);
    if (parsedTag !== null) {
      currentSlotStart = clamp(parsedTag, startSec, endSec);
    }
    cursor = matchIdx + match[0].length;
  }

  const tailText = stripSubtitleMarkup(cueBody.slice(cursor));
  const tailWords = extractSpokenWords(tailText);
  if (tailWords.length > 0) {
    slots.push({ words: tailWords, startSec: currentSlotStart });
  }

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    const nextStart = i + 1 < slots.length ? slots[i + 1].startSec : endSec;
    const slotSpan = clamp(nextStart - slot.startSec, 0.12, 0.75 * slot.words.length);
    const perWordDur = slotSpan / slot.words.length;

    for (let wIdx = 0; wIdx < slot.words.length; wIdx += 1) {
      const text = slot.words[wIdx];
      const wStart = slot.startSec + wIdx * perWordDur;
      rawWords.push({
        text,
        effectiveWords: computeEffectiveWordWeight(text),
        startSec: wStart,
        explicitEndSec: slot.words.length > 1 ? wStart + perWordDur : undefined,
      });
    }
  }

  return slots.length > 0;
}

/**
 * Parses a WebVTT (`.vtt`) caption payload into a `TranscriptTimeline`, preserving word-level
 * karaoke timestamps when present and filtering header/STYLE/NOTE metadata blocks.
 */
export function parseWebVtt(vttText: string, meta: ParseTranscriptMeta = {}): TranscriptTimeline {
  const blocks = normalizeNewlines(vttText).split(/\n{2,}/);
  const rawWords: RawWordInput[] = [];
  const rawSpans: NonSpeechSpan[] = [];
  let sawWordOffsets = false;

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) continue;
    if (/^(?:WEBVTT|NOTE\b|STYLE\b|REGION\b)/i.test(trimmedBlock)) continue;

    const lines = trimmedBlock.split('\n');
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timing = parseArrowTimingLine(lines[timingIdx]);
    if (!timing) continue;

    const cueBody = lines
      .slice(timingIdx + 1)
      .join(' ')
      .trim();
    if (!cueBody) continue;

    if (appendWebVttKaraokeCue(rawWords, rawSpans, timing.startSec, timing.endSec, cueBody)) {
      sawWordOffsets = true;
    } else {
      appendPhraseCueWords(
        rawWords,
        rawSpans,
        timing.startSec,
        timing.endSec,
        stripSubtitleMarkup(cueBody),
      );
    }
  }

  return buildTimelineFromRawWords(rawWords, rawSpans, { ...meta, sawWordOffsets });
}

/**
 * Parses a SubRip (`.srt`) caption payload into a `TranscriptTimeline`.
 */
export function parseSrt(srtText: string, meta: ParseTranscriptMeta = {}): TranscriptTimeline {
  const blocks = normalizeNewlines(srtText).split(/\n{2,}/);
  const rawWords: RawWordInput[] = [];
  const rawSpans: NonSpeechSpan[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timing = parseArrowTimingLine(lines[timingIdx]);
    if (!timing) continue;

    const cleanBody = stripSubtitleMarkup(lines.slice(timingIdx + 1).join(' '));
    appendPhraseCueWords(rawWords, rawSpans, timing.startSec, timing.endSec, cleanBody);
  }

  return buildTimelineFromRawWords(rawWords, rawSpans, {
    ...meta,
    isAutoGenerated: meta.isAutoGenerated ?? false,
  });
}

function readXmlAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/**
 * Parses W3C TTML / DFXP timed-text XML payloads into a `TranscriptTimeline`.
 */
export function parseTtml(xmlText: string, meta: ParseTranscriptMeta = {}): TranscriptTimeline {
  const normalized = normalizeNewlines(xmlText);
  const tickMatch = /ttp:tickRate\s*=\s*["'](\d+)["']/i.exec(normalized);
  const tickRate = tickMatch ? Number(tickMatch[1]) : 10_000_000;

  const rawWords: RawWordInput[] = [];
  const rawSpans: NonSpeechSpan[] = [];

  const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  for (const match of normalized.matchAll(pTagRe)) {
    const attrs = match[1] ?? '';
    const inner = match[2] ?? '';

    const beginAttr = readXmlAttr(attrs, 'begin');
    if (!beginAttr) continue;
    const startSec = parseSubtitleTimestamp(beginAttr, tickRate);
    if (startSec === null) continue;

    const endAttr = readXmlAttr(attrs, 'end');
    const durAttr = readXmlAttr(attrs, 'dur');

    let endSec: number | null = endAttr ? parseSubtitleTimestamp(endAttr, tickRate) : null;
    if (endSec === null && durAttr) {
      const durSec = parseSubtitleTimestamp(durAttr, tickRate);
      if (durSec !== null) endSec = startSec + durSec;
    }
    if (endSec === null || endSec <= startSec) {
      endSec = startSec + 2.0;
    }

    const cleanText = stripSubtitleMarkup(inner);
    appendPhraseCueWords(rawWords, rawSpans, startSec, endSec, cleanText);
  }

  return buildTimelineFromRawWords(rawWords, rawSpans, {
    ...meta,
    isAutoGenerated: meta.isAutoGenerated ?? false,
  });
}

/**
 * Converts HTML5 `TextTrack` cues (`VTTCue[]` / `CueLike[]`) into a `TranscriptTimeline`.
 */
export function parseTextTrackCues(
  cues: readonly CueLike[],
  meta: ParseTranscriptMeta = {},
): TranscriptTimeline {
  const rawWords: RawWordInput[] = [];
  const rawSpans: NonSpeechSpan[] = [];

  for (const cue of cues) {
    if (
      !cue ||
      typeof cue.startTime !== 'number' ||
      !Number.isFinite(cue.startTime) ||
      typeof cue.endTime !== 'number' ||
      !Number.isFinite(cue.endTime)
    ) {
      continue;
    }
    const cleanText = stripSubtitleMarkup(cue.text ?? '');
    appendPhraseCueWords(rawWords, rawSpans, cue.startTime, cue.endTime, cleanText);
  }

  return buildTimelineFromRawWords(rawWords, rawSpans, {
    ...meta,
    isAutoGenerated: meta.isAutoGenerated ?? false,
  });
}

/**
 * Auto-detects WebVTT, TTML/DFXP, or SRT subtitle text and parses it into a `TranscriptTimeline`.
 */
export function parseSubtitlePayload(
  rawText: string,
  urlOrMime = '',
  meta: ParseTranscriptMeta = {},
): TranscriptTimeline {
  const trimmed = normalizeNewlines(rawText).trim();
  const hint = urlOrMime.toLowerCase();

  if (hint.includes('text/vtt') || /\.vtt(?:[?#]|$)/i.test(hint) || /^WEBVTT\b/i.test(trimmed)) {
    return parseWebVtt(rawText, meta);
  }

  if (
    hint.includes('ttml') ||
    hint.includes('dfxp') ||
    /\.(?:ttml|dfxp|xml)(?:[?#]|$)/i.test(hint) ||
    /^<(?:tt|\?xml)\b/i.test(trimmed) ||
    /<p\b[^>]*begin\s*=/i.test(trimmed)
  ) {
    return parseTtml(rawText, meta);
  }

  if (
    hint.includes('subrip') ||
    /\.srt(?:[?#]|$)/i.test(hint) ||
    /^\d+\n[^\n]*-->/m.test(trimmed)
  ) {
    return parseSrt(rawText, meta);
  }

  if (trimmed.includes('-->')) {
    return parseWebVtt(rawText, meta);
  }

  return buildTimelineFromRawWords([], [], meta);
}
