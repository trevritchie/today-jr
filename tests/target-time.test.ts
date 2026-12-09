import { describe, expect, it } from 'vitest';
import { buildDurationForecastTable, queryDurationForecast } from '../src/core/duration-predictor';
import {
  computeSuggestedFitChips,
  parseTargetTimeInput,
  solveTargetWpmForDuration,
} from '../src/core/target-time';
import { parseJson3Transcript } from '../src/core/transcript-parser';
import { DEFAULT_SETTINGS, TodayJrSettings, TranscriptTimeline } from '../src/core/types';

function makeMixedTimeline(): TranscriptTimeline {
  const segsSteady = Array.from({ length: 25 }, (_, i) => ({
    utf8: `word${i} `,
    tOffsetMs: i * 400,
  }));
  return parseJson3Transcript({
    events: [
      { tStartMs: 0, dDurationMs: 10000, segs: segsSteady },
      { tStartMs: 10000, dDurationMs: 10000, segs: segsSteady },
      { tStartMs: 20000, dDurationMs: 10000, segs: segsSteady },
      { tStartMs: 30000, dDurationMs: 15000, segs: [{ utf8: '[Music]' }] },
    ],
  });
}

describe('parseTargetTimeInput', () => {
  const localNoonMs = new Date(2026, 11, 7, 12, 0, 0, 0).getTime();

  it('parses English duration formats and bare minutes', () => {
    expect(parseTargetTimeInput('12m', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 720,
      mode: 'duration',
    });
    expect(parseTargetTimeInput('12.5', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 750,
      mode: 'duration',
    });
    expect(parseTargetTimeInput('12:30', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 750,
      mode: 'duration',
    });
    expect(parseTargetTimeInput('1h 15m', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 4500,
      mode: 'duration',
    });
    expect(parseTargetTimeInput('1:05:10', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 3910,
      mode: 'duration',
    });
    expect(parseTargetTimeInput('45s', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 45,
      mode: 'duration',
    });
  });

  it('parses wall-clock finish times, rolls midnight forward cleanly, and rejects past times', () => {
    expect(parseTargetTimeInput('12:15pm', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 900,
      mode: 'clock',
    });
    expect(parseTargetTimeInput('by 15:30', localNoonMs)).toEqual({
      ok: true,
      targetRemainingSec: 3.5 * 3600,
      mode: 'clock',
    });

    const lateNightMs = new Date(2026, 11, 7, 23, 30, 0, 0).getTime();
    expect(parseTargetTimeInput('12:15am', lateNightMs)).toEqual({
      ok: true,
      targetRemainingSec: 45 * 60,
      mode: 'clock',
    });

    expect(parseTargetTimeInput('10:00am', localNoonMs).ok).toBe(false);
    expect(parseTargetTimeInput('bad input', localNoonMs).ok).toBe(false);
    expect(parseTargetTimeInput('25:99pm', localNoonMs).ok).toBe(false);
  });
});

describe('computeSuggestedFitChips & solveTargetWpmForDuration', () => {
  it('generates distinct clean chips below remaining raw time', () => {
    const standard = computeSuggestedFitChips(22 * 60);
    expect(standard.length).toBeGreaterThanOrEqual(2);
    expect(standard.every((c) => c.targetSec < 22 * 60)).toBe(true);

    const shortClip = computeSuggestedFitChips(45);
    expect(shortClip.length).toBeGreaterThanOrEqual(2);
    expect(shortClip.every((c) => c.targetSec < 45)).toBe(true);

    expect(computeSuggestedFitChips(10)).toEqual([]);
  });

  it('solves target WPM accurately against duration-predictor and respects music/speed caps', () => {
    const timeline = makeMixedTimeline();
    const settings: TodayJrSettings = {
      ...DEFAULT_SETTINGS,
      minSpeed: 0.7,
      maxSpeed: 2.2,
      autoSkipMusic: true,
    };

    const fastestTable = buildDurationForecastTable(timeline, 45, { ...settings, targetWpm: 450 })!;
    const slowestTable = buildDurationForecastTable(timeline, 45, { ...settings, targetWpm: 80 })!;
    const fastestRem = queryDurationForecast(fastestTable, 0).predictedRemainingWallSec;
    const slowestRem = queryDurationForecast(slowestTable, 0).predictedRemainingWallSec;
    const desiredGoal = Math.round((fastestRem + slowestRem) / 2);

    const solved = solveTargetWpmForDuration(timeline, 45, 0, settings, desiredGoal);
    expect(solved).not.toBeNull();
    expect(solved!.clamped).toBeNull();
    expect(Math.abs(solved!.predictedRemainingWallSec - desiredGoal)).toBeLessThanOrEqual(1.2);

    const verifyTable = buildDurationForecastTable(timeline, 45, {
      ...settings,
      targetWpm: solved!.targetWpm,
    })!;
    expect(queryDurationForecast(verifyTable, 0).predictedRemainingWallSec).toBeCloseTo(
      solved!.predictedRemainingWallSec,
      2,
    );

    const impossiblyFast = solveTargetWpmForDuration(timeline, 45, 0, settings, 5);
    expect(impossiblyFast).not.toBeNull();
    expect(impossiblyFast!.clamped).toBe('fast');
    expect(impossiblyFast!.targetWpm).toBe(450);

    const impossiblySlow = solveTargetWpmForDuration(timeline, 45, 0, settings, 120);
    expect(impossiblySlow).not.toBeNull();
    expect(impossiblySlow!.clamped).toBe('slow');
    expect(impossiblySlow!.targetWpm).toBe(80);
  });

  it('solves accurately late in long videos using bounded [startTimeSec, duration] simulation', () => {
    const events = [];
    for (let t = 0; t < 3600; t += 10) {
      events.push({
        tStartMs: t * 1000,
        dDurationMs: 10000,
        segs: Array.from({ length: 22 }, (_, i) => ({
          utf8: `w${i} `,
          tOffsetMs: i * 440,
        })),
      });
    }
    const longTimeline = parseJson3Transcript({ events });
    const settings: TodayJrSettings = { ...DEFAULT_SETTINGS, minSpeed: 0.6, maxSpeed: 2.5 };

    // At t = 3000s (600s raw left), request 420s remaining wall time
    const lateSolved = solveTargetWpmForDuration(longTimeline, 3600, 3000, settings, 420);
    expect(lateSolved).not.toBeNull();
    expect(lateSolved!.clamped).toBeNull();
    expect(Math.abs(lateSolved!.predictedRemainingWallSec - 420)).toBeLessThanOrEqual(4);
  });
});
