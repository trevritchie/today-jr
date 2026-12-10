import { SmartPacingOptions } from './content-density';
import {
  clamp,
  ControllerStatus,
  ControllerTickResult,
  DEFAULT_SETTINGS,
  PaceResponsiveness,
  SmartPacingCue,
  TodayJrSettings,
  TranscriptTimeline,
} from './types';
import { DEFAULT_SAMPLER_CONFIG, isMusicSpanSoon, sampleWpmAt } from './wpm-sampler';

const MICRO_PAUSE_MAX_SEC = DEFAULT_SAMPLER_CONFIG.microPauseMaxSec; // 1.5s
const SHORT_PAUSE_MAX_SEC = 3.0;
const TRAILING_WORD_COMFORT_SEC = 0.35;
const PRE_BRAKE_LEAD_SEC = 0.55;
const STEP_SIZE = 0.05;

/**
 * Non-speech targets are deliberate setpoints ("Natural 1x", music bypass, silence boost). They
 * approach monotonically, so the anti-chatter deadband is skipped and playback lands exactly.
 */
const EXACT_SETPOINT_STATUSES: ReadonlySet<ControllerStatus> = new Set([
  'music_bypass',
  'silence_natural',
  'silence_boost',
]);

const RESPONSIVENESS_PROFILES: Record<
  PaceResponsiveness,
  { slewSpeech: number; slewSilence: number; slewPreBrake: number; hysteresis: number }
> = {
  steady: { slewSpeech: 0.12, slewSilence: 0.25, slewPreBrake: 1.0, hysteresis: 0.08 },
  balanced: { slewSpeech: 0.2, slewSilence: 0.4, slewPreBrake: 1.25, hysteresis: 0.06 },
  snappy: { slewSpeech: 0.35, slewSilence: 0.65, slewPreBrake: 1.6, hysteresis: 0.05 },
};

function quantizeRateWithHysteresis(
  target: number,
  currentQuantized: number,
  hysteresis: number,
  capToSingleStep = false,
  bounds?: { min: number; max: number },
  exactSetpoint = false,
): number {
  const clampedTarget = clamp(target, 0.1, 4.0);
  // The deadband must never strand playback short of the user's own speed limits.
  const approachingBound =
    bounds !== undefined &&
    ((clampedTarget <= bounds.min + 1e-6 && currentQuantized > clampedTarget) ||
      (clampedTarget >= bounds.max - 1e-6 && currentQuantized < clampedTarget));
  if (
    !approachingBound &&
    !exactSetpoint &&
    Math.abs(clampedTarget - currentQuantized) < hysteresis
  ) {
    return currentQuantized;
  }
  const snapped = Math.round(clampedTarget / STEP_SIZE) * STEP_SIZE;
  const bounded =
    capToSingleStep && Math.abs(snapped - currentQuantized) > STEP_SIZE
      ? currentQuantized + Math.sign(snapped - currentQuantized) * STEP_SIZE
      : snapped;
  return Number(clamp(bounded, 0.1, 4.0).toFixed(2));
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
  private lastStepSign = 0;
  private sinceLastStepWallSec = Number.POSITIVE_INFINITY;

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
    this.lastStepSign = 0;
    this.sinceLastStepWallSec = Number.POSITIVE_INFINITY;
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
    this.lastStepSign = 0;
    this.sinceLastStepWallSec = Number.POSITIVE_INFINITY;
    return {
      appliedRate: this.appliedRate,
      smoothedRate: this.smoothedRate,
      status: desired.status,
      speakerWpm: desired.speakerWpm,
      pacingCue: desired.pacingCue ?? null,
    };
  }

  public tick(currentTimeSec: number, dtWallSec: number): ControllerTickResult {
    if (!this.settings.enabled) {
      this.smoothedRate = 1.0;
      this.appliedRate = 1.0;
      return {
        appliedRate: 1.0,
        smoothedRate: 1.0,
        status: 'disabled',
        speakerWpm: null,
        pacingCue: null,
      };
    }

    const profile = this.getResponsivenessProfile();
    const desired = this.computeDesiredTarget(currentTimeSec);

    this.sinceLastStepWallSec += Math.max(0, dtWallSec);
    if (desired.status !== 'speaking') {
      this.lastStepSign = 0;
    }

    const pendingDir = Math.sign(desired.targetRate - this.appliedRate);
    const isReversalWithinDwell =
      desired.status === 'speaking' &&
      this.lastStepSign !== 0 &&
      this.sinceLastStepWallSec <= 4.0 &&
      pendingDir === -this.lastStepSign;
    const effectiveSlew = isReversalWithinDwell
      ? desired.slewRatePerSec * 0.6
      : desired.slewRatePerSec;

    this.smoothedRate = slewLimit(this.smoothedRate, desired.targetRate, effectiveSlew, dtWallSec);

    const rateScale = Math.max(1.0, this.appliedRate);
    const baseHysteresis = profile.hysteresis * rateScale;
    const effectiveHysteresis = isReversalWithinDwell
      ? baseHysteresis + 0.055 * rateScale
      : baseHysteresis;

    const nextApplied = quantizeRateWithHysteresis(
      this.smoothedRate,
      this.appliedRate,
      effectiveHysteresis,
      desired.status === 'speaking' && dtWallSec <= 0.35,
      { min: this.settings.minSpeed, max: this.settings.maxSpeed },
      EXACT_SETPOINT_STATUSES.has(desired.status),
    );
    if (nextApplied !== this.appliedRate) {
      this.lastStepSign = Math.sign(nextApplied - this.appliedRate);
      this.sinceLastStepWallSec = 0;
    }
    this.appliedRate = nextApplied;

    return {
      appliedRate: this.appliedRate,
      smoothedRate: this.smoothedRate,
      status: desired.status,
      speakerWpm: desired.speakerWpm,
      pacingCue: desired.pacingCue ?? null,
    };
  }

  private getResponsivenessProfile() {
    return (
      RESPONSIVENESS_PROFILES[this.settings.responsiveness] ?? RESPONSIVENESS_PROFILES.balanced
    );
  }

  private getSmartPacingOptions(): SmartPacingOptions {
    return {
      discountFillers: this.settings.discountFillers,
      easeTechnicalDensity: this.settings.easeTechnicalDensity,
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
    pacingCue?: SmartPacingCue;
  } {
    const profile = this.getResponsivenessProfile();

    if (!this.settings.enabled) {
      return {
        targetRate: 1.0,
        slewRatePerSec: profile.slewSilence,
        status: 'disabled',
        speakerWpm: null,
      };
    }

    if (!this.timeline || this.timeline.words.length === 0) {
      const fb = clamp(this.settings.fallbackSpeed, 0.1, 4.0);
      return {
        targetRate: fb,
        slewRatePerSec: profile.slewSilence,
        status: 'no_captions',
        speakerWpm: null,
      };
    }

    const smartPacing = this.getSmartPacingOptions();
    const sample = sampleWpmAt(this.timeline, currentTimeSec, undefined, smartPacing);

    if (sample.inMusicSpan && this.settings.autoSkipMusic) {
      return {
        targetRate: 1.0,
        slewRatePerSec: profile.slewPreBrake,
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
        slewRatePerSec: profile.slewSpeech,
        status: 'speaking',
        speakerWpm: Math.round(sample.effectiveWpm),
        pacingCue: sample.pacingCue ?? null,
      };
    }

    // 2. Short transition pause (1.5s .. 3.0s): hold last speech rate to avoid music/ambience warble
    if (!isIntroSilence && sample.gapDurationSec < SHORT_PAUSE_MAX_SEC) {
      return {
        targetRate: this.lastSpeechTargetRate,
        slewRatePerSec: profile.slewSpeech,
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
        undefined,
        smartPacing,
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
        slewRatePerSec: Math.max(profile.slewPreBrake, neededSlew),
        status: 'pre_brake',
        speakerWpm: upcomingSample.hasWords ? Math.round(upcomingSample.effectiveWpm) : null,
      };
    }

    // 4. Sustained non-speech (>= 3.0s, or silent intro before first word)
    if (this.settings.silenceMode === 'boost') {
      if (
        this.settings.autoSkipMusic &&
        isMusicSpanSoon(this.timeline, currentTimeSec, 1.5 * Math.max(1.0, this.smoothedRate))
      ) {
        return {
          targetRate: 1.0,
          slewRatePerSec: profile.slewPreBrake,
          status: 'music_bypass',
          speakerWpm: null,
        };
      }
      const boostRate = Math.max(this.settings.minSpeed, this.settings.silenceBoostSpeed);
      return {
        targetRate: boostRate,
        slewRatePerSec: profile.slewSilence,
        status: 'silence_boost',
        speakerWpm: null,
      };
    }

    if (this.settings.silenceMode === 'hold') {
      return {
        targetRate: this.lastSpeechTargetRate,
        slewRatePerSec: profile.slewSpeech,
        status: 'silence_hold',
        speakerWpm: null,
      };
    }

    return {
      targetRate: 1.0,
      slewRatePerSec: profile.slewSilence,
      status: 'silence_natural',
      speakerWpm: null,
    };
  }
}
