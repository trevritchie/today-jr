import {
  computeWindowSmartAdjustment,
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
 * Asymmetric triangular kernel peaking at `t + kernelPeakOffsetSec` (1.0)
 * and tapering to 0.35 at both window edges (`t - lookbackSec`, `t + lookaheadSec`).
 */
function triangularKernelWeight(
  posSec: number,
  currentTimeSec: number,
  cfg: SamplerConfig,
): number {
  const minEdge = 0.35;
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

  // Locate surrounding words relative to current playhead
  const nextIdx = upperBoundStartSec(timeline, currentTimeSec);
  const prevIdx = nextIdx - 1;

  const prevWord = prevIdx >= 0 ? words[prevIdx] : null;
  const nextWord = nextIdx < words.length ? words[nextIdx] : null;

  const isInsidePrevWord = prevWord !== null && currentTimeSec <= prevWord.endSec;

  let timeSincePrevWordSec: number;
  let timeToNextWordSec: number;
  let gapDurationSec: number;

  if (isInsidePrevWord) {
    timeSincePrevWordSec = 0;
    timeToNextWordSec = nextWord
      ? Math.max(0, nextWord.startSec - currentTimeSec)
      : Number.POSITIVE_INFINITY;
    gapDurationSec = 0;
  } else if (prevWord && nextWord) {
    timeSincePrevWordSec = Math.max(0, currentTimeSec - prevWord.endSec);
    timeToNextWordSec = Math.max(0, nextWord.startSec - currentTimeSec);
    gapDurationSec = Math.max(0, nextWord.startSec - prevWord.endSec);
  } else if (!prevWord && nextWord) {
    // Intro before first word
    timeSincePrevWordSec = Math.max(0, currentTimeSec);
    timeToNextWordSec = Math.max(0, nextWord.startSec - currentTimeSec);
    gapDurationSec = nextWord.startSec;
  } else {
    // Outro after final word
    timeSincePrevWordSec = prevWord
      ? Math.max(0, currentTimeSec - prevWord.endSec)
      : currentTimeSec;
    timeToNextWordSec = Number.POSITIVE_INFINITY;
    gapDurationSec = timeSincePrevWordSec;
  }

  // Gather words whose midpoint falls within [t - lookbackSec, t + lookaheadSec]
  const winStart = currentTimeSec - config.lookbackSec;
  const winEnd = currentTimeSec + config.lookaheadSec;
  const searchFrom = lowerBoundEndSec(timeline, winStart - 1.0);

  const windowWords: typeof words = [];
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

  if (windowWords.length === 0) {
    return {
      hasWords: false,
      effectiveWpm: 0,
      rawWpm: 0,
      activeSpeechSec: 0,
      gapDurationSec,
      timeSincePrevWordSec,
      timeToNextWordSec,
      inMusicSpan,
      pacingCue: null,
    };
  }

  const useSmartPacing = Boolean(
    smartPacing && (smartPacing.discountFillers || smartPacing.easeTechnicalDensity),
  );
  const densityIndex = useSmartPacing ? getContentDensityIndex(timeline) : null;

  // Partition window words into contiguous active speech runs separated by gaps > microPauseMaxSec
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

    let runEffWords = 0;
    let runFillerEffWords = 0;
    let runRawWords = 0;
    let runDensePoints = 0;
    for (let j = runStartIdx; j < i; j += 1) {
      const w = windowWords[j];
      const origIdx = windowIndices[j];
      runEffWords += w.effectiveWords;
      runRawWords += 1;

      if (densityIndex) {
        const fMult = densityIndex.fillerMultiplier[origIdx];
        runFillerEffWords +=
          smartPacing?.discountFillers && fMult < 1.0
            ? Math.min(w.effectiveWords, 1.0) * fMult
            : w.effectiveWords;
        if (smartPacing?.easeTechnicalDensity) {
          const dScore = densityIndex.densityScore[origIdx];
          if (dScore > 0) {
            runDensePoints += dScore;
            denseTokenCount += 1;
          }
        }
      } else {
        runFillerEffWords += w.effectiveWords;
      }
    }

    const runMid = (first.startSec + last.endSec) * 0.5;
    const weight = triangularKernelWeight(runMid, currentTimeSec, config);

    weightedEffWords += weight * runEffWords;
    weightedFillerEffWords += weight * runFillerEffWords;
    weightedRawWords += weight * runRawWords;
    weightedDensePoints += weight * runDensePoints;
    weightedDurationSec += weight * runDur;

    runStartIdx = i;
  }

  let adjustedWeightedEffWords = weightedEffWords;
  let pacingCue: SmartPacingCue = null;
  if (useSmartPacing && smartPacing) {
    const adj = computeWindowSmartAdjustment({
      weightedEffWords,
      weightedFillerEffWords,
      weightedRawWords,
      weightedDensePoints,
      denseTokenCount,
      options: smartPacing,
    });
    adjustedWeightedEffWords = weightedEffWords * adj.multiplier;
    pacingCue = adj.pacingCue;
  }

  // Bayesian shrinkage prior for very sparse utterances (< 2s active speech)
  // Fades smoothly to 0 once >= priorFadeSec of real speech is observed so steady rates have zero bias.
  const fadeRatio = Math.max(0, 1 - unweightedActiveSec / config.priorFadeSec);
  const priorSec = config.maxPriorSec * fadeRatio;
  const priorWords = (priorSec * config.priorWordsPerMin) / 60;

  const denomSec = Math.max(0.05, weightedDurationSec + priorSec);
  const effectiveWpm = ((adjustedWeightedEffWords + priorWords) / denomSec) * 60;
  const rawWpm = ((weightedRawWords + priorWords) / denomSec) * 60;

  return {
    hasWords: true,
    effectiveWpm,
    rawWpm,
    activeSpeechSec: unweightedActiveSec,
    gapDurationSec,
    timeSincePrevWordSec,
    timeToNextWordSec,
    inMusicSpan,
    pacingCue,
  };
}
