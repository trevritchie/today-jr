import { clamp, SmartPacingCue, TranscriptTimeline } from './types';

export interface SmartPacingOptions {
  discountFillers: boolean;
  easeTechnicalDensity: boolean;
}

export interface ContentDensityIndex {
  fillerMultiplier: Float32Array;
  densityScore: Float32Array;
  isMostlyAllCaps: boolean;
}

const CURLY_APOSTROPHE_RE = /[\u2018\u2019\u201B]/g;
const EDGE_ALPHA_PUNCT_RE = /^[^a-z0-9]+|[^a-z0-9]+$/gi;
const RAW_EDGE_PUNCT_RE = /^[^A-Za-z0-9$%_]+|[^A-Za-z0-9%]+$/g;
const HAS_DIGIT_RE = /\d/;
const CAMEL_CASE_RE = /[a-z][A-Z]/;
const SNAKE_CASE_RE = /[a-z0-9]_[a-z0-9]/i;
const TECH_SEPARATOR_RE = /[a-z0-9](?:\/|::|\.)[a-z0-9]/i;
const MATH_PARENS_RE = /^[a-z]\([a-z0-9+\-*\s]+\)$/i;
const GENUINE_ACRONYM_RE = /^(?:[A-Z]{2,6}s?|[A-Z]{2,}[0-9]+)$/;
const ALPHA_WORD_RE = /^[a-z]+$/;
const HAS_LOWER_ALPHA_RE = /[a-z]/;

const VOCAL_FILLERS = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'uhm',
  'erm',
  'er',
  'ah',
  'ahh',
  'hmm',
  'hm',
  'mhm',
  'uh-huh',
]);

const LEXICAL_FILLERS = new Set([
  'basically',
  'literally',
  'actually',
  'honestly',
  'obviously',
  'anyway',
  'anyways',
  'essentially',
  'totally',
  'definitely',
]);

const TWO_WORD_FILLERS = new Set([
  'you know',
  'i mean',
  'kind of',
  'sort of',
  'so yeah',
  'yeah so',
  'okay so',
  'ok so',
  'right so',
  'or whatever',
  'and stuff',
  'you see',
]);

const COMMON_UPPERCASE_WORDS = new Set([
  'OK',
  'TV',
  'US',
  'UK',
  'AM',
  'PM',
  'VS',
  'NO',
  'SO',
  'MY',
  'WE',
  'HE',
  'IT',
  'IS',
  'IN',
  'ON',
  'TO',
  'OF',
  'OR',
  'AT',
  'BY',
  'IF',
  'UP',
  'DO',
  'GO',
  'BE',
  'ME',
  'AS',
  'AN',
  'ALL',
  'THE',
  'AND',
  'FOR',
  'YOU',
  'ARE',
  'NOT',
  'BUT',
  'CAN',
  'OUT',
  'NOW',
  'ONE',
  'TWO',
  'HOW',
  'WHY',
  'WHO',
  'YES',
  'NEW',
  'BIG',
  'END',
  'TOP',
]);

const COMMON_LONG_WORDS = new Set([
  'everything',
  'something',
  'everyone',
  'different',
  'important',
  'understand',
  'remember',
  'together',
  'probably',
  'beautiful',
  'wonderful',
  'interested',
  'interesting',
  'especially',
  'everybody',
  'sometimes',
  'afternoon',
  'yesterday',
  'tomorrow',
  'character',
  'community',
  'experience',
  'question',
  'questions',
  'possible',
  'continue',
  'personal',
  'business',
  'building',
  'anything',
  'whatever',
  'whenever',
  'wherever',
  'completely',
  'absolutely',
  'apparently',
  'certainly',
  'seriously',
  'definitely',
  'actually',
  'basically',
  'literally',
  'obviously',
  'essentially',
  'following',
  'happening',
  'listening',
  'watching',
  'talking',
  'thinking',
  'learning',
  'teaching',
  'starting',
  'finishing',
  'everywhere',
  'anywhere',
  'somewhere',
  'otherwise',
  'therefore',
  'however',
  'although',
  'information',
  'government',
  'population',
  'opportunity',
  'significant',
  'significantly',
  'immediately',
  'unfortunately',
  'comfortable',
  'considering',
  'relationship',
  'relationships',
  'conversation',
  'organization',
  'performance',
  'independent',
  'environment',
  'traditional',
  'development',
  'particular',
  'particularly',
  'specifically',
  'necessarily',
  'potentially',
  'practically',
  'wonderfully',
  'frustrating',
  'demonstration',
  'explanation',
]);

const TECHNICAL_TERM_RE =
  /(?:ology|metric|graph|ization|izing|ising|scopic|morphism|chronous|ometry|kinesis|genesis|hedron|algorithm|heuristic|theorem|protocol|quantum|neural|matrix|vector|tensor|schema|kernel|binary|latency|entropy|derivative|integral|polynomial|asymptotic|catalyst|molecule|protein|genome|enzyme|synapse|amortization|arbitrage|synthesis|recursion|mutex|shader|compiler|runtime|cipher|hashing|topology|gradient|eigen|stochastic|bayesian|fourier|laplace|covariance|throughput|concurrency|idempotent|polymorphism|abstraction|serialization|deserialization|cryptography|microarchitecture)$/;

const densityCache = new WeakMap<TranscriptTimeline, ContentDensityIndex>();

function normalizeAlphaToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(CURLY_APOSTROPHE_RE, "'")
    .replace(EDGE_ALPHA_PUNCT_RE, '')
    .trim();
}

function detectMostlyAllCaps(timeline: TranscriptTimeline): boolean {
  let longAlphaCount = 0;
  let allCapsCount = 0;
  for (const w of timeline.words) {
    const clean = w.text.replace(EDGE_ALPHA_PUNCT_RE, '');
    if (clean.length < 3) continue;
    if (/^[A-Za-z]+$/.test(clean)) {
      longAlphaCount += 1;
      if (!HAS_LOWER_ALPHA_RE.test(clean)) {
        allCapsCount += 1;
      }
    }
  }
  return longAlphaCount >= 6 && allCapsCount / longAlphaCount > 0.65;
}

/**
 * Returns the effective word weight of a token after optional filler-word discounting.
 */
export function computeFillerWordWeight(
  effectiveWords: number,
  fillerFactor: number,
  discountFillers: boolean,
): number {
  if (!discountFillers || fillerFactor >= 1.0) {
    return effectiveWords;
  }
  return Math.min(effectiveWords, 1.0) * fillerFactor;
}

function scoreTechnicalToken(rawText: string, norm: string, isMostlyAllCaps: boolean): number {
  const stripped = rawText.replace(RAW_EDGE_PUNCT_RE, '');
  if (!stripped) return 0;

  if (HAS_DIGIT_RE.test(stripped)) return 1.0;

  if (
    CAMEL_CASE_RE.test(stripped) ||
    SNAKE_CASE_RE.test(stripped) ||
    TECH_SEPARATOR_RE.test(stripped) ||
    MATH_PARENS_RE.test(stripped)
  ) {
    return 1.0;
  }

  if (
    !isMostlyAllCaps &&
    GENUINE_ACRONYM_RE.test(stripped) &&
    !COMMON_UPPERCASE_WORDS.has(stripped.toUpperCase())
  ) {
    return 0.85;
  }

  if (ALPHA_WORD_RE.test(norm) && !COMMON_LONG_WORDS.has(norm)) {
    if (norm.length >= 11 || (norm.length >= 7 && TECHNICAL_TERM_RE.test(norm))) {
      return 0.65;
    }
  }

  return 0;
}

/**
 * Classifies filler tokens and technical density once per timeline via WeakMap caching.
 */
export function getContentDensityIndex(timeline: TranscriptTimeline): ContentDensityIndex {
  const cached = densityCache.get(timeline);
  if (cached) return cached;

  const n = timeline.words.length;
  const fillerMultiplier = new Float32Array(n).fill(1.0);
  const densityScore = new Float32Array(n);
  const isMostlyAllCaps = detectMostlyAllCaps(timeline);
  const normTokens = timeline.words.map((w) => normalizeAlphaToken(w.text));

  for (let i = 0; i < n; i += 1) {
    const norm = normTokens[i];
    if (VOCAL_FILLERS.has(norm)) {
      fillerMultiplier[i] = 0.35;
    } else if (LEXICAL_FILLERS.has(norm)) {
      fillerMultiplier[i] = 0.55;
    }

    if (i + 1 < n) {
      const gap = timeline.words[i + 1].startSec - timeline.words[i].endSec;
      if (gap <= 1.2 && TWO_WORD_FILLERS.has(`${norm} ${normTokens[i + 1]}`)) {
        fillerMultiplier[i] = Math.min(fillerMultiplier[i], 0.5);
        fillerMultiplier[i + 1] = Math.min(fillerMultiplier[i + 1], 0.5);
      }
    }
  }

  for (let i = 0; i < n; i += 1) {
    if (fillerMultiplier[i] < 1.0) continue;
    densityScore[i] = scoreTechnicalToken(timeline.words[i].text, normTokens[i], isMostlyAllCaps);
  }

  const index: ContentDensityIndex = { fillerMultiplier, densityScore, isMostlyAllCaps };
  densityCache.set(timeline, index);
  return index;
}

/**
 * Computes bounded effective-WPM adjustment for filler discount `[0.88, 1.00]` and clustered
 * technical easing `[1.00, 1.18]` across an active lookahead speech window.
 */
export function computeWindowSmartAdjustment(params: {
  weightedEffWords: number;
  weightedFillerEffWords: number;
  weightedRawWords: number;
  weightedDensePoints: number;
  denseTokenCount: number;
  options: SmartPacingOptions;
}): { multiplier: number; pacingCue: SmartPacingCue } {
  const {
    weightedEffWords,
    weightedFillerEffWords,
    weightedRawWords,
    weightedDensePoints,
    denseTokenCount,
    options,
  } = params;

  const fillerRatio =
    options.discountFillers && weightedEffWords > 0
      ? clamp(weightedFillerEffWords / weightedEffWords, 0.88, 1.0)
      : 1.0;

  const densityFraction = weightedRawWords > 0 ? weightedDensePoints / weightedRawWords : 0;
  const densityMultiplier =
    options.easeTechnicalDensity && denseTokenCount >= 2 && densityFraction > 0.12
      ? 1.0 + 0.18 * clamp((densityFraction - 0.12) / 0.28, 0, 1)
      : 1.0;

  const multiplier = fillerRatio * densityMultiplier;
  const pacingCue: SmartPacingCue =
    multiplier >= 1.06 ? 'dense' : multiplier <= 0.93 ? 'filler' : null;

  return { multiplier, pacingCue };
}
