import { getContentDensityIndex, SmartPacingOptions } from '../../src/core/content-density';
import { formatClockRemaining } from '../../src/core/time-format';
import { clamp } from '../../src/core/types';
import { sampleWpmAt } from '../../src/core/wpm-sampler';
import { mapMediaTimeToWallTime } from './simulator';
import {
  JarringMoment,
  SimulationResult,
  SimulationSample,
  SloCheck,
  SloStatus,
  SmartPacingComparison,
  VideoBenchmarkMetrics,
} from './types';

function percentile(sortedAsc: readonly number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  const idx = clamp((sortedAsc.length - 1) * p, 0, sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

function findSampleAtMedia(
  samples: readonly SimulationSample[],
  mediaSec: number,
): SimulationSample | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].tMedia < mediaSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return samples[lo];
}

function extractSnippet(sim: SimulationResult, mediaTimeSec: number): string {
  const { words } = sim.timeline;
  if (words.length === 0) return '';
  let idx = 0;
  while (idx < words.length && words[idx].endSec < mediaTimeSec) {
    idx += 1;
  }
  const start = Math.max(0, idx - 4);
  const end = Math.min(words.length, idx + 8);
  return words
    .slice(start, end)
    .map((w) => w.text)
    .join(' ');
}

function computeSpeechWindowStats(sim: SimulationResult): {
  speechWindowCount: number;
  unclampedWindowCount: number;
  deliveredEffWpmMean: number | null;
  deliveredEffWpmMedian: number | null;
  deliveredEffWpmP10: number | null;
  deliveredEffWpmP90: number | null;
  deliveredRawWpmMean: number | null;
  unclampedMaeWpm: number | null;
  unclampedMaePct: number | null;
  within10PctShare: number | null;
  within15PctShare: number | null;
  pctClampedMin: number;
  pctClampedMax: number;
} {
  const { samples, heardWords, actualTotalWallSec, effectiveSettings } = sim;
  const targetWpm = effectiveSettings.targetWpm;

  let speakingTicks = 0;
  let clampedMinTicks = 0;
  let clampedMaxTicks = 0;
  for (const s of samples) {
    if (s.status !== 'speaking') continue;
    speakingTicks += 1;
    if (s.appliedRate <= effectiveSettings.minSpeed + 0.01) clampedMinTicks += 1;
    if (s.appliedRate >= effectiveSettings.maxSpeed - 0.01) clampedMaxTicks += 1;
  }

  const allEffWpms: number[] = [];
  const allRawWpms: number[] = [];
  const unclampedWpms: number[] = [];

  const speechRuns: Array<{ wallStartSec: number; wallEndSec: number }> = [];
  for (let i = 0; i < heardWords.length; i += 1) {
    const hw = heardWords[i];
    if (speechRuns.length === 0) {
      speechRuns.push({ wallStartSec: hw.wallStartSec, wallEndSec: hw.wallEndSec });
      continue;
    }
    const prevHw = heardWords[i - 1];
    if (hw.mediaStartSec - prevHw.mediaEndSec <= 1.5) {
      speechRuns[speechRuns.length - 1].wallEndSec = Math.max(
        speechRuns[speechRuns.length - 1].wallEndSec,
        hw.wallEndSec,
      );
    } else {
      speechRuns.push({ wallStartSec: hw.wallStartSec, wallEndSec: hw.wallEndSec });
    }
  }

  if (actualTotalWallSec >= 5.0 && heardWords.length > 0) {
    let sampleCursor = 0;
    let wordCursor = 0;
    let runCursor = 0;

    for (let wStart = 0; wStart + 5.0 <= actualTotalWallSec; wStart += 1.0) {
      const wEnd = wStart + 5.0;

      while (sampleCursor < samples.length && samples[sampleCursor].tWall < wStart) {
        sampleCursor += 1;
      }
      while (
        wordCursor < heardWords.length &&
        (heardWords[wordCursor].wallStartSec + heardWords[wordCursor].wallEndSec) * 0.5 < wStart
      ) {
        wordCursor += 1;
      }
      while (runCursor < speechRuns.length && speechRuns[runCursor].wallEndSec <= wStart) {
        runCursor += 1;
      }

      let activeWallSec = 0;
      for (let rIdx = runCursor; rIdx < speechRuns.length; rIdx += 1) {
        const r = speechRuns[rIdx];
        if (r.wallStartSec >= wEnd) break;
        const overlap = Math.min(wEnd, r.wallEndSec) - Math.max(wStart, r.wallStartSec);
        if (overlap > 0) activeWallSec += overlap;
      }

      let winClampedTicks = 0;
      let winSpeakTicks = 0;
      for (let i = sampleCursor; i < samples.length && samples[i].tWall < wEnd; i += 1) {
        const s = samples[i];
        if (s.status !== 'speaking') continue;
        winSpeakTicks += 1;
        if (
          s.appliedRate <= effectiveSettings.minSpeed + 0.01 ||
          s.appliedRate >= effectiveSettings.maxSpeed - 0.01
        ) {
          winClampedTicks += 1;
        }
      }

      if (activeWallSec < 2.0 || winSpeakTicks === 0) continue;

      let effWords = 0;
      let rawWords = 0;
      for (let j = wordCursor; j < heardWords.length; j += 1) {
        const w = heardWords[j];
        const midWall = (w.wallStartSec + w.wallEndSec) * 0.5;
        if (midWall >= wEnd) break;
        if (midWall >= wStart) {
          effWords += w.effectiveWords;
          rawWords += 1;
        }
      }

      if (rawWords === 0) continue;

      const effWpm = (effWords / activeWallSec) * 60;
      const rawWpm = (rawWords / activeWallSec) * 60;
      allEffWpms.push(effWpm);
      allRawWpms.push(rawWpm);

      if (winClampedTicks / winSpeakTicks < 0.35) {
        unclampedWpms.push(effWpm);
      }
    }
  }

  const sortedEff = [...allEffWpms].sort((a, b) => a - b);
  const evalSet = unclampedWpms.length > 0 ? unclampedWpms : allEffWpms;
  const unclampedErrors = evalSet.map((w) => Math.abs(w - targetWpm));
  const unclampedMaeWpm = mean(unclampedErrors);
  const unclampedMaePct = unclampedMaeWpm !== null ? (unclampedMaeWpm / targetWpm) * 100 : null;

  const within10PctShare =
    unclampedWpms.length > 0
      ? unclampedWpms.filter((w) => Math.abs(w - targetWpm) <= targetWpm * 0.1).length /
        unclampedWpms.length
      : null;
  const within15PctShare =
    unclampedWpms.length > 0
      ? unclampedWpms.filter((w) => Math.abs(w - targetWpm) <= targetWpm * 0.15).length /
        unclampedWpms.length
      : null;

  return {
    speechWindowCount: allEffWpms.length,
    unclampedWindowCount: unclampedWpms.length,
    deliveredEffWpmMean: mean(allEffWpms),
    deliveredEffWpmMedian: percentile(sortedEff, 0.5),
    deliveredEffWpmP10: percentile(sortedEff, 0.1),
    deliveredEffWpmP90: percentile(sortedEff, 0.9),
    deliveredRawWpmMean: mean(allRawWpms),
    unclampedMaeWpm,
    unclampedMaePct,
    within10PctShare,
    within15PctShare,
    pctClampedMin: speakingTicks > 0 ? (clampedMinTicks / speakingTicks) * 100 : 0,
    pctClampedMax: speakingTicks > 0 ? (clampedMaxTicks / speakingTicks) * 100 : 0,
  };
}

function computeSmoothnessStats(sim: SimulationResult): {
  stepsPerMin: number;
  reversalsPerMin: number;
  p95Swing3s: number;
  maxSwing3s: number;
  maxSingleStepSpeech: number;
  topJarringMoments: JarringMoment[];
} {
  const { samples, actualTotalWallSec } = sim;
  const dt = samples.length > 1 ? samples[1].tWall - samples[0].tWall : 0.05;

  let speakingWallSec = 0;
  let stepCount = 0;
  let reversalCount = 0;
  let maxSingleStepSpeech = 0;
  let lastStepSign = 0;
  let lastStepWall = -100;

  for (let i = 0; i < samples.length; i += 1) {
    const curr = samples[i];
    if (curr.status !== 'speaking') {
      lastStepSign = 0;
      continue;
    }
    speakingWallSec += dt;
    if (i === 0 || samples[i - 1].status !== 'speaking') continue;

    const delta = curr.appliedRate - samples[i - 1].appliedRate;
    const absDelta = Math.abs(delta);
    maxSingleStepSpeech = Math.max(maxSingleStepSpeech, absDelta);

    if (absDelta >= 0.049) {
      stepCount += 1;
      const sign = Math.sign(delta);
      if (lastStepSign !== 0 && sign !== lastStepSign && curr.tWall - lastStepWall <= 3.0) {
        reversalCount += 1;
      }
      lastStepSign = sign;
      lastStepWall = curr.tWall;
    }
  }

  const swings: number[] = [];
  const candidates: JarringMoment[] = [];
  let cursor = 0;

  for (let wStart = 0; wStart + 3.0 <= actualTotalWallSec; wStart += 1.0) {
    const wEnd = wStart + 3.0;
    while (cursor < samples.length && samples[cursor].tWall < wStart) {
      cursor += 1;
    }

    let speakTicks = 0;
    let minRate = Infinity;
    let maxRate = -Infinity;
    let winReversals = 0;
    let prevSign = 0;
    let prevRate: number | null = null;
    let firstMediaSec = 0;

    for (let i = cursor; i < samples.length && samples[i].tWall < wEnd; i += 1) {
      const s = samples[i];
      if (s.status !== 'speaking') {
        prevRate = null;
        prevSign = 0;
        continue;
      }
      if (speakTicks === 0) firstMediaSec = s.tMedia;
      speakTicks += 1;
      minRate = Math.min(minRate, s.appliedRate);
      maxRate = Math.max(maxRate, s.appliedRate);
      if (prevRate !== null) {
        const d = s.appliedRate - prevRate;
        if (Math.abs(d) >= 0.049) {
          const sign = Math.sign(d);
          if (prevSign !== 0 && sign !== prevSign) winReversals += 1;
          prevSign = sign;
        }
      }
      prevRate = s.appliedRate;
    }

    if (speakTicks * dt < 2.0) continue;

    const swing = Number((maxRate - minRate).toFixed(2));
    swings.push(swing);
    if (swing >= 0.15 || winReversals >= 1) {
      candidates.push({
        mediaTimeSec: firstMediaSec,
        wallTimeSec: wStart,
        timeLabel: formatClockRemaining(firstMediaSec),
        swing,
        reversals: winReversals,
        minRate,
        maxRate,
        snippet: extractSnippet(sim, firstMediaSec),
      });
    }
  }

  swings.sort((a, b) => a - b);
  candidates.sort((a, b) => b.swing + b.reversals * 0.12 - (a.swing + a.reversals * 0.12));

  const topJarringMoments: JarringMoment[] = [];
  for (const c of candidates) {
    if (topJarringMoments.length >= 5) break;
    if (topJarringMoments.some((m) => Math.abs(m.mediaTimeSec - c.mediaTimeSec) < 10)) continue;
    topJarringMoments.push(c);
  }

  const speakingMin = Math.max(0.05, speakingWallSec / 60);
  return {
    stepsPerMin: speakingWallSec > 1 ? stepCount / speakingMin : 0,
    reversalsPerMin: speakingWallSec > 1 ? reversalCount / speakingMin : 0,
    p95Swing3s: percentile(swings, 0.95) ?? 0,
    maxSwing3s: swings.length > 0 ? swings[swings.length - 1] : 0,
    maxSingleStepSpeech,
    topJarringMoments,
  };
}

function computePauseAndMusicStats(sim: SimulationResult): {
  stateWallPct: Record<string, number>;
  pauseCount: number;
  preBrakeArrivalErrP95: number | null;
  clippedEntryCount: number;
  clippedEntryPct: number | null;
  musicVideoLeakPct: number | null;
  musicCueLeakPct: number | null;
} {
  const { samples, timeline, effectiveSettings, isMusicCategoryBypass } = sim;
  const counts: Record<string, number> = {};
  for (const s of samples) {
    counts[s.status] = (counts[s.status] ?? 0) + 1;
  }
  const stateWallPct: Record<string, number> = {};
  for (const [k, v] of Object.entries(counts)) {
    stateWallPct[k] = samples.length > 0 ? (v / samples.length) * 100 : 0;
  }

  const smartOpts: SmartPacingOptions = {
    discountFillers: effectiveSettings.discountFillers,
    easeTechnicalDensity: effectiveSettings.easeTechnicalDensity,
  };

  const pauseExits: number[] = [];
  if (timeline.words.length > 0 && timeline.words[0].startSec >= 3.0) {
    pauseExits.push(timeline.words[0].startSec);
  }
  for (let i = 1; i < timeline.words.length; i += 1) {
    if (timeline.words[i].startSec - timeline.words[i - 1].endSec >= 3.0) {
      pauseExits.push(timeline.words[i].startSec);
    }
  }

  const arrivalErrors: number[] = [];
  let clippedEntryCount = 0;

  for (const wordStart of pauseExits) {
    const sample = findSampleAtMedia(samples, wordStart);
    if (!sample) continue;
    const idealSample = sampleWpmAt(timeline, wordStart + 0.5, undefined, smartOpts);
    if (idealSample.inMusicSpan && effectiveSettings.autoSkipMusic) continue;

    const idealRate =
      idealSample.hasWords && idealSample.effectiveWpm > 0
        ? clamp(
            effectiveSettings.targetWpm / idealSample.effectiveWpm,
            effectiveSettings.minSpeed,
            effectiveSettings.maxSpeed,
          )
        : 1.0;
    arrivalErrors.push(Math.abs(sample.appliedRate - idealRate));
    if (sample.appliedRate > idealRate + 0.25) {
      clippedEntryCount += 1;
    }
  }

  arrivalErrors.sort((a, b) => a - b);

  let musicVideoLeakPct: number | null = null;
  if (isMusicCategoryBypass) {
    const leaked = samples.filter((s) => Math.abs(s.appliedRate - 1.0) > 0.01).length;
    musicVideoLeakPct = samples.length > 0 ? (leaked / samples.length) * 100 : 0;
  }

  let musicCueTicks = 0;
  let musicCueLeaked = 0;
  const musicSpans = timeline.nonSpeechSpans.filter((sp) => sp.kind === 'music');
  if (musicSpans.length > 0 && !isMusicCategoryBypass && effectiveSettings.autoSkipMusic) {
    for (const s of samples) {
      const insideAfterEntry = musicSpans.some(
        (sp) => s.tMedia >= sp.startSec + 1.5 && s.tMedia <= sp.endSec,
      );
      if (!insideAfterEntry) continue;
      musicCueTicks += 1;
      if (s.appliedRate > 1.05) musicCueLeaked += 1;
    }
  }

  return {
    stateWallPct,
    pauseCount: pauseExits.length,
    preBrakeArrivalErrP95: percentile(arrivalErrors, 0.95),
    clippedEntryCount,
    clippedEntryPct: pauseExits.length > 0 ? (clippedEntryCount / pauseExits.length) * 100 : null,
    musicVideoLeakPct,
    musicCueLeakPct: musicCueTicks > 0 ? (musicCueLeaked / musicCueTicks) * 100 : null,
  };
}

export function computeBenchmarkMetrics(sim: SimulationResult): VideoBenchmarkMetrics {
  const speech = computeSpeechWindowStats(sim);
  const smooth = computeSmoothnessStats(sim);
  const pauseMusic = computePauseAndMusicStats(sim);

  return {
    totalDurationSec: sim.fixture.durationSec,
    actualWallSec: sim.actualTotalWallSec,
    effectiveAvgRate:
      sim.actualTotalWallSec > 0 ? sim.fixture.durationSec / sim.actualTotalWallSec : 1.0,
    wordCount: sim.timeline.words.length,
    avgSourceWpm: sim.timeline.averageWpm,
    ...speech,
    ...smooth,
    ...pauseMusic,
    forecastErrorPct: sim.forecastErrorPct,
    fitToTimeErrorPct: sim.fitToTimeErrorPct,
  };
}

function deliveredWpmForMediaWindow(
  sim: SimulationResult,
  mStart: number,
  mEnd: number,
): number | null {
  let effWords = 0;
  let count = 0;
  for (const w of sim.timeline.words) {
    const mid = (w.startSec + w.endSec) * 0.5;
    if (mid >= mStart && mid < mEnd) {
      effWords += w.effectiveWords;
      count += 1;
    }
  }
  if (count === 0) return null;
  const wallStart = mapMediaTimeToWallTime(sim.samples, mStart);
  const wallEnd = mapMediaTimeToWallTime(sim.samples, mEnd);
  const dtWall = wallEnd - wallStart;
  if (dtWall <= 0.5) return null;
  return (effWords / dtWall) * 60;
}

export function compareSmartPacing(
  baselineSim: SimulationResult,
  smartSim: SimulationResult,
): SmartPacingComparison {
  const timeline = baselineSim.timeline;
  const densityIndex = getContentDensityIndex(timeline);
  const smartOpts: SmartPacingOptions = { discountFillers: true, easeTechnicalDensity: true };

  const denseDeltas: number[] = [];
  const fillerDeltas: number[] = [];

  for (let mStart = 0; mStart + 5.0 <= baselineSim.fixture.durationSec; mStart += 5.0) {
    const mEnd = mStart + 5.0;
    const sample = sampleWpmAt(timeline, mStart + 2.5, undefined, smartOpts);
    if (!sample.hasWords || sample.inMusicSpan) continue;

    const baseWpm = deliveredWpmForMediaWindow(baselineSim, mStart, mEnd);
    const smartWpm = deliveredWpmForMediaWindow(smartSim, mStart, mEnd);
    if (baseWpm === null || smartWpm === null) continue;

    if (sample.pacingCue === 'dense') {
      denseDeltas.push(smartWpm - baseWpm);
    } else if (sample.pacingCue === 'filler') {
      fillerDeltas.push(smartWpm - baseWpm);
    }
  }

  const baseSmooth = computeSmoothnessStats(baselineSim);
  const smartSmooth = computeSmoothnessStats(smartSim);

  let allCapsFalseDensePct: number | null = null;
  if (densityIndex.isMostlyAllCaps) {
    const speaking = smartSim.samples.filter((s) => s.status === 'speaking');
    const falseDense = speaking.filter((s) => s.pacingCue === 'dense').length;
    allCapsFalseDensePct = speaking.length > 0 ? (falseDense / speaking.length) * 100 : 0;
  }

  return {
    fixtureId: baselineSim.fixture.id,
    denseWindowCount: denseDeltas.length,
    denseWindowDeltaWpm: mean(denseDeltas),
    fillerWindowCount: fillerDeltas.length,
    fillerWindowDeltaWpm: mean(fillerDeltas),
    smartReversalDelta: smartSmooth.reversalsPerMin - baseSmooth.reversalsPerMin,
    allCapsFalseDensePct,
  };
}

function gradeUpperBound(
  val: number | null,
  passMax: number,
  warnMax: number,
  unit = '',
): { label: string; status: SloStatus } {
  if (val === null) return { label: 'n/a', status: 'skip' };
  const label = `${val.toFixed(2)}${unit}`;
  if (val <= passMax) return { label, status: 'pass' };
  if (val <= warnMax) return { label, status: 'warn' };
  return { label, status: 'fail' };
}

function gradeLowerBound(
  val: number | null,
  passMin: number,
  warnMin: number,
  unit = '',
): { label: string; status: SloStatus } {
  if (val === null) return { label: 'n/a', status: 'skip' };
  const label = `${val.toFixed(1)}${unit}`;
  if (val >= passMin) return { label, status: 'pass' };
  if (val >= warnMin) return { label, status: 'warn' };
  return { label, status: 'fail' };
}

export function evaluateSloChecks(
  metrics: VideoBenchmarkMetrics,
  isMusicCategoryBypass: boolean,
  isBoostProfile: boolean,
): { checks: SloCheck[]; overallStatus: 'pass' | 'warn' | 'fail' } {
  const checks: SloCheck[] = [];

  if (isMusicCategoryBypass) {
    const leak = metrics.musicVideoLeakPct ?? 0;
    checks.push({
      name: 'Music Video Rate Leak',
      valueLabel: `${leak.toFixed(2)}%`,
      targetLabel: '0.00%',
      status: leak === 0 ? 'pass' : 'fail',
    });
  } else {
    const mae = gradeUpperBound(
      metrics.unclampedWindowCount > 0 ? metrics.unclampedMaePct : null,
      8.0,
      12.0,
      '%',
    );
    checks.push({
      name: 'Unclamped WPM MAE',
      valueLabel: mae.label,
      targetLabel: '<= 8.0%',
      status: mae.status,
    });

    const w15 = gradeLowerBound(
      metrics.within15PctShare !== null ? metrics.within15PctShare * 100 : null,
      80,
      70,
      '%',
    );
    checks.push({
      name: 'Within +/-15% Target',
      valueLabel: w15.label,
      targetLabel: '>= 80%',
      status: w15.status,
    });

    const rev = gradeUpperBound(metrics.reversalsPerMin, 2.5, 4.5, '/m');
    checks.push({
      name: 'Speech Reversals/min',
      valueLabel: rev.label,
      targetLabel: '<= 2.5/m',
      status: rev.status,
    });

    const swing = gradeUpperBound(metrics.p95Swing3s, 0.25, 0.35, 'x');
    checks.push({
      name: 'P95 3s Speech Swing',
      valueLabel: swing.label,
      targetLabel: '<= 0.25x',
      status: swing.status,
    });

    const step = gradeUpperBound(metrics.maxSingleStepSpeech, 0.055, 0.105, 'x');
    checks.push({
      name: 'Max Single Step',
      valueLabel: step.label,
      targetLabel: '<= 0.05x',
      status: step.status,
    });

    if (isBoostProfile && metrics.pauseCount > 0) {
      const clip = gradeUpperBound(metrics.clippedEntryPct, 5.0, 10.0, '%');
      checks.push({
        name: 'Clipped Pause Exits',
        valueLabel: clip.label,
        targetLabel: '<= 5.0%',
        status: clip.status,
      });
    }

    if (metrics.musicCueLeakPct !== null) {
      const cue = gradeUpperBound(metrics.musicCueLeakPct, 2.0, 5.0, '%');
      checks.push({
        name: '[Music] Cue Leak',
        valueLabel: cue.label,
        targetLabel: '<= 2.0%',
        status: cue.status,
      });
    }

    const fc = gradeUpperBound(metrics.forecastErrorPct, 2.0, 4.0, '%');
    checks.push({
      name: 'Forecast Error',
      valueLabel: fc.label,
      targetLabel: '<= 2.0%',
      status: fc.status,
    });
  }

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  return {
    checks,
    overallStatus: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
  };
}
