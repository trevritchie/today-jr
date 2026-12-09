import {
  computeFillerWordWeight,
  computeWindowSmartAdjustment,
  ContentDensityIndex,
  getContentDensityIndex,
  SmartPacingOptions,
} from './content-density';
import { SmartPacingCue, TranscriptTimeline, WpmSample } from './types';

export interface SamplerConfig {
  lookbackSec: number;
  lookaheadSec: number;
  kernelPeakOffsetSec: number;
  microPauseMaxSec: number;
  priorWordsPerMin: number;
  maxPriorSec: number;
  priorFadeSec: number;
}

/**
 * Natural inter-word slack (sec) allowed on top of a word's own duration. Longer silences that
 * stay below `microPauseMaxSec` (dramatic beats, breaths) are not speech time, so they must not
 * deflate the measured speaking pace.
 */
const INTRA_RUN_GAP_SLACK_SEC = 0.45;

export const DEFAULT_SAMPLER_CONFIG: SamplerConfig = {
  lookbackSec: 3.0,
  lookaheadSec: 6.0,
  kernelPeakOffsetSec: 1.0,
  microPauseMaxSec: 1.5,
  priorWordsPerMin: 150,
  maxPriorSec: 1.5,
  priorFadeSec: 2.0,
};

/**
 * Binary search returning the first index `i` where `words[i].endSec >= targetSec`.
 */
function lowerBoundEndSec(timeline: TranscriptTimeline, targetSec: number): number {
  const { words } = timeline;
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (words[mid].endSec < targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Binary search returning the first index `i` where `words[i].startSec > targetSec`.
 */
function upperBoundStartSec(timeline: TranscriptTimeline, targetSec: number): number {
  const { words } = timeline;
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (words[mid].startSec <= targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function isInsideMusicSpan(timeline: TranscriptTimeline, tSec: number): boolean {
  const spans = timeline.nonSpeechSpans;
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].endSec < tSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  for (let i = lo; i < spans.length && spans[i].startSec <= tSec; i += 1) {
    if (spans[i].kind === 'music' && spans[i].startSec <= tSec && tSec <= spans[i].endSec) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if any `music` non-speech span overlaps `[tSec, tSec + Math.max(0, leadSec)]`.
 */
export function isMusicSpanSoon(
  timeline: TranscriptTimeline,
  tSec: number,
  leadSec: number,
): boolean {
  const spans = timeline.nonSpeechSpans;
  const horizonEnd = tSec + Math.max(0, leadSec);
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].endSec < tSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  for (let i = lo; i < spans.length && spans[i].startSec <= horizonEnd; i += 1) {
    if (spans[i].kind === 'music' && spans[i].endSec >= tSec && spans[i].startSec <= horizonEnd) {
      return true;
    }
  }
  return false;
}

/**
 * Asymmetric triangular kernel peaking at `t + kernelPeakOffsetSec` (1.0)
 * and tapering smoothly to 0.50 at both window edges (`t - lookbackSec`, `t + lookaheadSec`).
 */
function triangularKernelWeight(
  posSec: number,
  currentTimeSec: number,
  cfg: SamplerConfig,
): number {
  const minEdge = 0.5;
  const peak = currentTimeSec + cfg.kernelPeakOffsetSec;
  const leftStart = currentTimeSec - cfg.lookbackSec;
  const rightEnd = currentTimeSec + cfg.lookaheadSec;

  if (posSec <= leftStart || posSec >= rightEnd) return minEdge;
  if (posSec <= peak) {
    const span = Math.max(0.001, peak - leftStart);
    return minEdge + (1 - minEdge) * ((posSec - leftStart) / span);
  }
  const span = Math.max(0.001, rightEnd - peak);
  return minEdge + (1 - minEdge) * ((rightEnd - posSec) / span);
}

interface SurroundingWordContext {
  timeSincePrevWordSec: number;
  timeToNextWordSec: number;
  gapDurationSec: number;
}

interface GatheredWindow {
  windowWords: TranscriptTimeline['words'];
  windowIndices: number[];
}

interface AccumulatedWindowStats {
  weightedEffWords: number;
  weightedFillerEffWords: number;
  weightedRawWords: number;
  weightedDensePoints: number;
  denseTokenCount: number;
  weightedDurationSec: number;
  unweightedActiveSec: number;
}

function locateSurroundingWords(
  timeline: TranscriptTimeline,
  currentTimeSec: number,
): SurroundingWordContext {
  const { words } = timeline;
  const nextIdx = upperBoundStartSec(timeline, currentTimeSec);
  const prevIdx = nextIdx - 1;
  const prevWord = prevIdx >= 0 ? words[prevIdx] : null;
  const nextWord = nextIdx < words.length ? words[nextIdx] : null;

  if (prevWord !== null && currentTimeSec <= prevWord.endSec) {
    return {
      timeSincePrevWordSec: 0,
      timeToNextWordSec: nextWord
        ? Math.max(0, nextWord.startSec - currentTimeSec)
        : Number.POSITIVE_INFINITY,
      gapDurationSec: 0,
    };
  }
  if (prevWord && nextWord) {
    return {
      timeSincePrevWordSec: Math.max(0, currentTimeSec - prevWord.endSec),
      timeToNextWordSec: Math.max(0, nextWord.startSec - currentTimeSec),
      gapDurationSec: Math.max(0, nextWord.startSec - prevWord.endSec),
    };
  }
  if (!prevWord && nextWord) {
    return {
      timeSincePrevWordSec: Math.max(0, currentTimeSec),
      timeToNextWordSec: Math.max(0, nextWord.startSec - currentTimeSec),
      gapDurationSec: nextWord.startSec,
    };
  }
  const trailing = prevWord ? Math.max(0, currentTimeSec - prevWord.endSec) : currentTimeSec;
  return {
    timeSincePrevWordSec: trailing,
    timeToNextWordSec: Number.POSITIVE_INFINITY,
    gapDurationSec: trailing,
  };
}

function gatherWindowWords(
  timeline: TranscriptTimeline,
  currentTimeSec: number,
  config: SamplerConfig,
): GatheredWindow {
  const { words } = timeline;
  const winStart = currentTimeSec - config.lookbackSec;
  const winEnd = currentTimeSec + config.lookaheadSec;
  const searchFrom = lowerBoundEndSec(timeline, winStart - 1.0);

  const windowWords: TranscriptTimeline['words'] = [];
  const windowIndices: number[] = [];
  for (let i = searchFrom; i < words.length; i += 1) {
    const w = words[i];
    if (w.startSec > winEnd + 1.0) break;
    const mid = (w.startSec + w.endSec) * 0.5;
    if (mid >= winStart && mid <= winEnd) {
      windowWords.push(w);
      windowIndices.push(i);
    }
  }
  return { windowWords, windowIndices };
}

function accumulateSpeechRuns(
  gathered: GatheredWindow,
  currentTimeSec: number,
  config: SamplerConfig,
  smartPacing: SmartPacingOptions | undefined,
  densityIndex: ContentDensityIndex | null,
): AccumulatedWindowStats {
  const { windowWords, windowIndices } = gathered;
  let weightedEffWords = 0;
  let weightedFillerEffWords = 0;
  let weightedRawWords = 0;
  let weightedDensePoints = 0;
  let denseTokenCount = 0;
  let weightedDurationSec = 0;
  let unweightedActiveSec = 0;

  let runStartIdx = 0;
  for (let i = 1; i <= windowWords.length; i += 1) {
    const isEndOfRun =
      i === windowWords.length ||
      windowWords[i].startSec - windowWords[i - 1].endSec > config.microPauseMaxSec;
    if (!isEndOfRun) continue;

    const first = windowWords[runStartIdx];
    const last = windowWords[i - 1];
    const runDur = Math.max(0.08, last.endSec - first.startSec);
    unweightedActiveSec += runDur;

    for (let j = runStartIdx; j < i; j += 1) {
      const w = windowWords[j];
      const origIdx = windowIndices[j];
      const ownDur = Math.max(0.06, w.endSec - w.startSec);
      const wDur =
        j < i - 1
          ? Math.min(
              Math.max(0.06, windowWords[j + 1].startSec - w.startSec),
              ownDur + INTRA_RUN_GAP_SLACK_SEC,
            )
          : ownDur;
      const wMid = (w.startSec + w.endSec) * 0.5;
      const wWeight = triangularKernelWeight(wMid, currentTimeSec, config);

      let fillerEff = w.effectiveWords;
      if (densityIndex) {
        fillerEff = computeFillerWordWeight(
          w.effectiveWords,
          densityIndex.fillerMultiplier[origIdx],
          Boolean(smartPacing?.discountFillers),
        );
        if (smartPacing?.easeTechnicalDensity) {
          const dScore = densityIndex.densityScore[origIdx];
          if (dScore > 0) {
            weightedDensePoints += wWeight * dScore;
            denseTokenCount += 1;
          }
        }
      }

      weightedEffWords += wWeight * w.effectiveWords;
      weightedFillerEffWords += wWeight * fillerEff;
      weightedRawWords += wWeight;
      weightedDurationSec += wWeight * wDur;
    }

    runStartIdx = i;
  }

  return {
    weightedEffWords,
    weightedFillerEffWords,
    weightedRawWords,
    weightedDensePoints,
    denseTokenCount,
    weightedDurationSec,
    unweightedActiveSec,
  };
}

/**
 * Computes active-speech WPM and pause context around `currentTimeSec` in O(log N).
 * Inter-word gaps > `microPauseMaxSec` are excluded from the speaking-time denominator
 * so pauses never masquerade as slow speech.
 */
export function sampleWpmAt(
  timeline: TranscriptTimeline,
  currentTimeSec: number,
  config: SamplerConfig = DEFAULT_SAMPLER_CONFIG,
  smartPacing?: SmartPacingOptions,
): WpmSample {
  const { words } = timeline;
  const inMusicSpan = isInsideMusicSpan(timeline, currentTimeSec);

  if (words.length === 0) {
    return {
      hasWords: false,
      effectiveWpm: 0,
      rawWpm: 0,
      activeSpeechSec: 0,
      gapDurationSec: Number.POSITIVE_INFINITY,
      timeSincePrevWordSec: currentTimeSec,
      timeToNextWordSec: Number.POSITIVE_INFINITY,
      inMusicSpan,
      pacingCue: null,
    };
  }

  const surrounding = locateSurroundingWords(timeline, currentTimeSec);
  const gathered = gatherWindowWords(timeline, currentTimeSec, config);
  if (gathered.windowWords.length === 0) {
    return {
      hasWords: false,
      effectiveWpm: 0,
      rawWpm: 0,
      activeSpeechSec: 0,
      gapDurationSec: surrounding.gapDurationSec,
      timeSincePrevWordSec: surrounding.timeSincePrevWordSec,
      timeToNextWordSec: surrounding.timeToNextWordSec,
      inMusicSpan,
      pacingCue: null,
    };
  }

  const useSmartPacing = Boolean(
    smartPacing && (smartPacing.discountFillers || smartPacing.easeTechnicalDensity),
  );
  const densityIndex = useSmartPacing ? getContentDensityIndex(timeline) : null;
  const stats = accumulateSpeechRuns(gathered, currentTimeSec, config, smartPacing, densityIndex);

  let adjustedWeightedEffWords = stats.weightedEffWords;
  let pacingCue: SmartPacingCue = null;
  if (useSmartPacing && smartPacing) {
    const adj = computeWindowSmartAdjustment({
      weightedEffWords: stats.weightedEffWords,
      weightedFillerEffWords: stats.weightedFillerEffWords,
      weightedRawWords: stats.weightedRawWords,
      weightedDensePoints: stats.weightedDensePoints,
      denseTokenCount: stats.denseTokenCount,
      options: smartPacing,
    });
    adjustedWeightedEffWords = stats.weightedEffWords * adj.multiplier;
    pacingCue = adj.pacingCue;
  }

  // Bayesian shrinkage prior for very sparse utterances (< 2s active speech)
  // Fades smoothly to 0 once >= priorFadeSec of real speech is observed so steady rates have zero bias.
  const fadeRatio = Math.max(0, 1 - stats.unweightedActiveSec / config.priorFadeSec);
  const priorSec = config.maxPriorSec * fadeRatio;
  const priorWords = (priorSec * config.priorWordsPerMin) / 60;

  const denomSec = Math.max(0.05, stats.weightedDurationSec + priorSec);
  const effectiveWpm = ((adjustedWeightedEffWords + priorWords) / denomSec) * 60;
  const rawWpm = ((stats.weightedRawWords + priorWords) / denomSec) * 60;

  return {
    hasWords: true,
    effectiveWpm,
    rawWpm,
    activeSpeechSec: stats.unweightedActiveSec,
    gapDurationSec: surrounding.gapDurationSec,
    timeSincePrevWordSec: surrounding.timeSincePrevWordSec,
    timeToNextWordSec: surrounding.timeToNextWordSec,
    inMusicSpan,
    pacingCue,
  };
}
