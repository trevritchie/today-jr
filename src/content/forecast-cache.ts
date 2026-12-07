import {
  buildConstantRateForecast,
  buildDurationForecastTable,
  DurationForecastTable,
  queryDurationForecast,
} from '../core/duration-predictor';
import { solveTargetWpmForDuration } from '../core/target-time';
import {
  DurationForecast,
  FitToTimeResult,
  TargetTimeClamp,
  TodayJrSettings,
  TranscriptTimeline,
} from '../core/types';

function buildForecastCacheKey(effective: TodayJrSettings, durationSec: number): string {
  return JSON.stringify({
    wpm: effective.targetWpm,
    min: effective.minSpeed,
    max: effective.maxSpeed,
    sm: effective.silenceMode,
    sb: effective.silenceBoostSpeed,
    mus: effective.autoSkipMusic,
    resp: effective.responsiveness,
    df: effective.discountFillers,
    etd: effective.easeTechnicalDensity,
    dur: Math.round(durationSec),
  });
}

/**
 * Owns simulated duration forecast table caching and temporary per-video Fit-to-Time overrides.
 */
export class ForecastCache {
  private table: DurationForecastTable | null = null;
  private cacheKey = '';
  private videoTargetWpmOverride: number | null = null;
  private fitClamped: TargetTimeClamp = null;

  public getVideoTargetWpmOverride(): number | null {
    return this.videoTargetWpmOverride;
  }

  public getFitClamped(): TargetTimeClamp {
    return this.fitClamped;
  }

  public invalidateTable(): void {
    this.table = null;
    this.cacheKey = '';
  }

  public clearFit(): void {
    this.videoTargetWpmOverride = null;
    this.fitClamped = null;
    this.invalidateTable();
  }

  public reset(): void {
    this.clearFit();
  }

  public computeForecast(params: {
    activeVideoId: string | null;
    video: HTMLVideoElement | null;
    timeline: TranscriptTimeline | null;
    manualOverride: boolean;
    effective: TodayJrSettings;
  }): DurationForecast | null {
    const { activeVideoId, video, timeline, manualOverride, effective } = params;
    if (!activeVideoId || !video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return null;
    }
    if (manualOverride) {
      return buildConstantRateForecast(video.duration, video.currentTime, video.playbackRate);
    }
    if (!timeline || timeline.words.length === 0) {
      return buildConstantRateForecast(video.duration, video.currentTime, effective.fallbackSpeed);
    }

    const nextKey = buildForecastCacheKey(effective, video.duration);
    if (!this.table || this.cacheKey !== nextKey) {
      this.table = buildDurationForecastTable(timeline, video.duration, effective);
      this.cacheKey = nextKey;
    }
    if (!this.table) {
      return buildConstantRateForecast(video.duration, video.currentTime, effective.fallbackSpeed);
    }
    return queryDurationForecast(this.table, video.currentTime);
  }

  public solveFit(params: {
    timeline: TranscriptTimeline | null;
    video: HTMLVideoElement | null;
    baseSettings: TodayJrSettings;
    targetRemainingSec: number;
  }): FitToTimeResult | null {
    const { timeline, video, baseSettings, targetRemainingSec } = params;
    if (
      !timeline ||
      timeline.words.length === 0 ||
      !video ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0
    ) {
      return null;
    }

    const solved = solveTargetWpmForDuration(
      timeline,
      video.duration,
      video.currentTime,
      baseSettings,
      targetRemainingSec,
    );
    if (!solved) return null;

    this.videoTargetWpmOverride = solved.targetWpm;
    this.fitClamped = solved.clamped;
    this.invalidateTable();
    return solved;
  }
}
