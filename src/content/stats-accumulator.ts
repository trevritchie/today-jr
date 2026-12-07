import { ControllerStatus, RuntimeMessage } from '../core/types';
import { postRuntimeMessageSafe } from './session-runtime-router';

/**
 * Accumulates real wall-clock playback savings for the active video while suppressing
 * phantom credit during buffering/stalls, then flushes batched deltas to background storage.
 */
export class StatsAccumulator {
  private timeSavedSec = 0;
  private pendingSavedDeltaSec = 0;
  private pendingWatchedDeltaSec = 0;
  private watchedCurrentVideoWallSec = 0;
  private countedCurrentVideo = false;
  private lastMediaTimeSec: number | null = null;

  public getTimeSavedSec(): number {
    return this.timeSavedSec;
  }

  public getPendingSavedDeltaSec(): number {
    return this.pendingSavedDeltaSec;
  }

  /**
   * Resets the media-progress watermark on seeks or pauses so jump offsets are never misread.
   */
  public resetMediaClock(): void {
    this.lastMediaTimeSec = null;
  }

  /**
   * Clears all counters and unsent deltas when switching away from or resetting a video.
   */
  public reset(): void {
    this.timeSavedSec = 0;
    this.pendingSavedDeltaSec = 0;
    this.pendingWatchedDeltaSec = 0;
    this.watchedCurrentVideoWallSec = 0;
    this.countedCurrentVideo = false;
    this.lastMediaTimeSec = null;
  }

  /**
   * Records a pacing tick only when media is unpaused, buffered (`readyState >= 3`), and
   * advancing forward in `currentTime`.
   */
  public recordTick(
    video: HTMLVideoElement,
    dtWallSec: number,
    appliedRate: number,
    status: ControllerStatus,
  ): void {
    if (video.paused || video.ended || status === 'no_captions') {
      this.lastMediaTimeSec = null;
      return;
    }
    if (typeof video.readyState === 'number' && video.readyState < 3) {
      this.lastMediaTimeSec = video.currentTime;
      return;
    }

    const prevMediaTime = this.lastMediaTimeSec;
    this.lastMediaTimeSec = video.currentTime;
    if (prevMediaTime === null || video.currentTime - prevMediaTime <= 0.005) {
      return;
    }

    const savedStep = dtWallSec * (appliedRate - 1.0);
    this.timeSavedSec += savedStep;
    this.pendingSavedDeltaSec += savedStep;
    this.pendingWatchedDeltaSec += dtWallSec;
    this.watchedCurrentVideoWallSec += dtWallSec;
  }

  /**
   * Flushes accumulated time-saved deltas to `service-worker.ts` when thresholds or `force` apply.
   */
  public flush(force: boolean, isContextValid: () => boolean, onInvalidated: () => void): void {
    if (!isContextValid()) return;
    if (!force && this.pendingWatchedDeltaSec < 15 && Math.abs(this.pendingSavedDeltaSec) < 5) {
      return;
    }
    if (this.pendingWatchedDeltaSec <= 0 && Math.abs(this.pendingSavedDeltaSec) < 0.05) {
      return;
    }

    const isNewVideo = !this.countedCurrentVideo && this.watchedCurrentVideoWallSec >= 10;
    const message: Extract<RuntimeMessage, { type: 'TJ_RECORD_TIME_SAVED' }> = {
      type: 'TJ_RECORD_TIME_SAVED',
      deltaSavedSec: this.pendingSavedDeltaSec,
      deltaWatchedWallSec: this.pendingWatchedDeltaSec,
      isNewVideo,
    };

    this.countedCurrentVideo = this.countedCurrentVideo || isNewVideo;
    this.pendingSavedDeltaSec = 0;
    this.pendingWatchedDeltaSec = 0;

    postRuntimeMessageSafe(message, isContextValid, onInvalidated);
  }
}
