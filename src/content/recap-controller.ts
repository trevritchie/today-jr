import { buildSlowRecapPlan, computeRecapRate, SlowRecapPlan, SlowRecapState } from '../core/recap';
import { TranscriptTimeline } from '../core/types';

export type RecapTickStep = 'inactive' | 'resumed' | { status: 'holding'; recapRate: number };

/**
 * Owns Slow-Mo Recap rewind/stacking state, expected-seek matching, and recap caption snippet.
 */
export class RecapController {
  private state: SlowRecapState | null = null;
  private expectedSeekSec: number | null = null;
  private snippet: string | null = null;

  public isActive(): boolean {
    return this.state !== null;
  }

  public getActiveSnippet(): string | null {
    return this.state ? this.snippet : null;
  }

  public clear(): void {
    this.state = null;
    this.expectedSeekSec = null;
    this.snippet = null;
  }

  /**
   * Starts or stacks a Slow-Mo Recap rewind on `video` and returns the computed toast plan.
   */
  public trigger(params: {
    video: HTMLVideoElement;
    timeline: TranscriptTimeline | null;
    backSec: number;
    currentAppliedRate: number;
    configuredRecapSpeed: number;
  }): SlowRecapPlan {
    const { video, timeline, backSec, currentAppliedRate, configuredRecapSpeed } = params;
    const returnAtSec = this.state ? this.state.returnAtSec : video.currentTime;
    const recapRate = this.state
      ? this.state.recapRate
      : computeRecapRate(currentAppliedRate, configuredRecapSpeed);

    const plan = buildSlowRecapPlan({
      timeline,
      currentTimeSec: video.currentTime,
      backSec,
      returnAtSec,
      recapRate,
    });

    this.state = { returnAtSec: plan.returnAtSec, recapRate: plan.recapRate };
    this.snippet = plan.recapSnippet;
    this.expectedSeekSec =
      Math.abs(video.currentTime - plan.targetSec) > 0.05 ? plan.targetSec : null;
    video.currentTime = plan.targetSec;

    return plan;
  }

  /**
   * Evaluates whether active Slow-Mo Recap should continue holding or auto-resume at `currentTimeSec`.
   */
  public evaluateTick(currentTimeSec: number): RecapTickStep {
    if (!this.state) return 'inactive';
    if (currentTimeSec >= this.state.returnAtSec) {
      this.clear();
      return 'resumed';
    }
    return { status: 'holding', recapRate: this.state.recapRate };
  }

  /**
   * Preserves recap state for our own rewind seek and cancels it on external user scrubs.
   */
  public handleSeeked(currentTimeSec: number): void {
    if (!this.state) return;
    if (this.expectedSeekSec !== null && Math.abs(currentTimeSec - this.expectedSeekSec) <= 1.5) {
      this.expectedSeekSec = null;
      return;
    }
    this.clear();
  }
}
