import {
  clamp,
  ControllerStatus,
  ControllerTickResult,
  DEFAULT_SETTINGS,
  TodayJrSettings,
  TranscriptTimeline,
} from './types';
import { DEFAULT_SAMPLER_CONFIG, sampleWpmAt } from './wpm-sampler';

const MICRO_PAUSE_MAX_SEC = DEFAULT_SAMPLER_CONFIG.microPauseMaxSec; // 1.5s
const SHORT_PAUSE_MAX_SEC = 3.0;
const TRAILING_WORD_COMFORT_SEC = 0.35;
const PRE_BRAKE_LEAD_SEC = 0.55;
const STEP_SIZE = 0.05;
const HYSTERESIS_HALF_BAND = 0.04;

const SLEW_SPEECH_PER_SEC = 0.2;
const SLEW_SILENCE_PER_SEC = 0.4;
const SLEW_PRE_BRAKE_PER_SEC = 1.25;

function quantizeRateWithHysteresis(target: number, currentQuantized: number): number {
  const clampedTarget = clamp(target, 0.1, 4.0);
  if (Math.abs(clampedTarget - currentQuantized) < HYSTERESIS_HALF_BAND) {
    return currentQuantized;
  }
  const snapped = Math.round(clampedTarget / STEP_SIZE) * STEP_SIZE;
  return Number(clamp(snapped, 0.1, 4.0).toFixed(2));
}

function slewLimit(
  current: number,
  target: number,
  maxDeltaPerSec: number,
  dtWallSec: number,
): number {
  if (dtWallSec <= 0) return current;
  const maxStep = maxDeltaPerSec * dtWallSec;
  const diff = target - current;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

/**
 * Stateful lookahead playback speed controller driven by transcript WPM samples.
 */
export class SpeedController {
  private settings: TodayJrSettings;
  private timeline: TranscriptTimeline | null = null;
  private smoothedRate = 1.0;
  private appliedRate = 1.0;
  private lastSpeechTargetRate = 1.0;

  constructor(settings: TodayJrSettings = DEFAULT_SETTINGS) {
    this.settings = { ...settings };
  }

  public setSettings(settings: TodayJrSettings): void {
    this.settings = { ...settings };
  }

  public setTimeline(timeline: TranscriptTimeline | null): void {
    this.timeline = timeline;
  }

  public reset(): void {
    this.smoothedRate = 1.0;
    this.appliedRate = 1.0;
    this.lastSpeechTargetRate = 1.0;
  }

  /**
   * Immediately aligns smoothed & applied rate after a user timeline scrub or jump,
   * bypassing normal slew lag so the new section plays at the right pace immediately.
   */
  public onSeek(currentTimeSec: number): ControllerTickResult {
    const desired = this.computeDesiredTarget(currentTimeSec);
    this.smoothedRate = desired.targetRate;
    this.appliedRate = Number(
      clamp(Math.round(desired.targetRate / STEP_SIZE) * STEP_SIZE, 0.1, 4.0).toFixed(2),
    );
    return {
      appliedRate: this.appliedRate,
      smoothedRate: this.smoothedRate,
      status: desired.status,
      speakerWpm: desired.speakerWpm,
    };
  }

  public tick(currentTimeSec: number, dtWallSec: number): ControllerTickResult {
    const desired = this.computeDesiredTarget(currentTimeSec);

    if (!this.settings.enabled) {
      this.smoothedRate = 1.0;
      this.appliedRate = 1.0;
      return {
        appliedRate: 1.0,
        smoothedRate: 1.0,
        status: 'disabled',
        speakerWpm: desired.speakerWpm,
      };
    }

    this.smoothedRate = slewLimit(
      this.smoothedRate,
      desired.targetRate,
      desired.slewRatePerSec,
      dtWallSec,
    );
    this.appliedRate = quantizeRateWithHysteresis(this.smoothedRate, this.appliedRate);

    return {
      appliedRate: this.appliedRate,
      smoothedRate: this.smoothedRate,
      status: desired.status,
      speakerWpm: desired.speakerWpm,
    };
  }

  private computeSpeechRateFromWpm(wpm: number): number {
    if (wpm <= 0) return this.lastSpeechTargetRate;
    const rawRatio = this.settings.targetWpm / wpm;
    return clamp(rawRatio, this.settings.minSpeed, this.settings.maxSpeed);
  }

  private computeDesiredTarget(currentTimeSec: number): {
    targetRate: number;
    slewRatePerSec: number;
    status: ControllerStatus;
    speakerWpm: number | null;
  } {
    if (!this.settings.enabled) {
      return {
        targetRate: 1.0,
        slewRatePerSec: SLEW_SILENCE_PER_SEC,
        status: 'disabled',
        speakerWpm: null,
      };
    }

    if (!this.timeline || this.timeline.words.length === 0) {
      const fb = clamp(this.settings.fallbackSpeed, 0.1, 4.0);
      return {
        targetRate: fb,
        slewRatePerSec: SLEW_SILENCE_PER_SEC,
        status: 'no_captions',
        speakerWpm: null,
      };
    }

    const sample = sampleWpmAt(this.timeline, currentTimeSec);

    if (sample.inMusicSpan && this.settings.autoSkipMusic) {
      return {
        targetRate: 1.0,
        slewRatePerSec: SLEW_SILENCE_PER_SEC,
        status: 'music_bypass',
        speakerWpm: sample.hasWords ? Math.round(sample.effectiveWpm) : null,
      };
    }

    const isActivelySpeaking = sample.timeSincePrevWordSec <= TRAILING_WORD_COMFORT_SEC;
    const isIntroSilence =
      this.timeline.words.length > 0 && currentTimeSec < this.timeline.words[0].startSec;

    // 1. Continuous speech or micro-pause (< 1.5s)
    if (
      sample.hasWords &&
      (isActivelySpeaking || (!isIntroSilence && sample.gapDurationSec < MICRO_PAUSE_MAX_SEC))
    ) {
      const rate = this.computeSpeechRateFromWpm(sample.effectiveWpm);
      this.lastSpeechTargetRate = rate;
      return {
        targetRate: rate,
        slewRatePerSec: SLEW_SPEECH_PER_SEC,
        status: 'speaking',
        speakerWpm: Math.round(sample.effectiveWpm),
      };
    }

    // 2. Short transition pause (1.5s .. 3.0s): hold last speech rate to avoid music/ambience warble
    if (!isIntroSilence && sample.gapDurationSec < SHORT_PAUSE_MAX_SEC) {
      return {
        targetRate: this.lastSpeechTargetRate,
        slewRatePerSec: SLEW_SPEECH_PER_SEC,
        status: 'short_pause',
        speakerWpm: sample.hasWords ? Math.round(sample.effectiveWpm) : null,
      };
    }

    // 3. Lookahead Pre-Braking: arrive at the upcoming speaker's rate BEFORE the next word starts
    const preBrakeHorizonSec = PRE_BRAKE_LEAD_SEC * Math.max(1.0, this.smoothedRate);
    if (
      Number.isFinite(sample.timeToNextWordSec) &&
      sample.timeToNextWordSec <= preBrakeHorizonSec
    ) {
      const upcomingSample = sampleWpmAt(
        this.timeline,
        currentTimeSec + sample.timeToNextWordSec + 0.5,
      );
      const upcomingRate = upcomingSample.hasWords
        ? this.computeSpeechRateFromWpm(upcomingSample.effectiveWpm)
        : this.lastSpeechTargetRate;
      this.lastSpeechTargetRate = upcomingRate;

      // Scale deceleration so playback reaches upcomingRate slightly before word 1 starts.
      const estWallToWordSec = sample.timeToNextWordSec / Math.max(1.0, this.smoothedRate);
      const neededSlew =
        Math.abs(upcomingRate - this.smoothedRate) / Math.max(0.15, estWallToWordSec - 0.08);

      return {
        targetRate: upcomingRate,
        slewRatePerSec: Math.max(SLEW_PRE_BRAKE_PER_SEC, neededSlew),
        status: 'pre_brake',
        speakerWpm: upcomingSample.hasWords ? Math.round(upcomingSample.effectiveWpm) : null,
      };
    }

    // 4. Sustained non-speech (>= 3.0s, or silent intro before first word)
    if (this.settings.silenceMode === 'boost') {
      const boostRate = clamp(
        this.settings.silenceBoostSpeed,
        this.settings.minSpeed,
        Math.max(this.settings.maxSpeed, this.settings.silenceBoostSpeed),
      );
      return {
        targetRate: boostRate,
        slewRatePerSec: SLEW_SILENCE_PER_SEC,
        status: 'silence_boost',
        speakerWpm: null,
      };
    }

    if (this.settings.silenceMode === 'hold') {
      return {
        targetRate: this.lastSpeechTargetRate,
        slewRatePerSec: SLEW_SPEECH_PER_SEC,
        status: 'silence_hold',
        speakerWpm: null,
      };
    }

    return {
      targetRate: 1.0,
      slewRatePerSec: SLEW_SILENCE_PER_SEC,
      status: 'silence_natural',
      speakerWpm: null,
    };
  }
}
