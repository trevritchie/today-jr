import {
  FitToTimeResult,
  RuntimeMessage,
  SilenceMode,
  TodayJrCommand,
  TodayJrSettings,
  TranscriptSearchResult,
  VideoTelemetry,
} from '../core/types';
import { getExt } from '../shared/browser-api';

/**
 * Dispatches an extension runtime message asynchronously while tearing down cleanly if
 * the extension context has been invalidated (e.g., update or reload).
 */
export function postRuntimeMessageSafe(
  message: RuntimeMessage,
  isContextValid: () => boolean,
  onInvalidated: () => void,
): void {
  void (async () => {
    try {
      await getExt().runtime.sendMessage(message);
    } catch (err) {
      if (!isContextValid() || String(err).includes('context invalidated')) {
        onInvalidated();
      }
    }
  })();
}

import type { PillCallbacks } from './player-pill-dom';

export interface PlaybackSessionActionTarget {
  applyFitToTime: (targetRemainingSec: number) => FitToTimeResult | null;
  clearFitToTime: () => void;
  searchActiveTranscript: (query: string, maxResults?: number) => TranscriptSearchResult;
  seekToTranscriptTime: (timeSec: number) => boolean;
  buildTelemetry: () => VideoTelemetry;
  toggleEnabledOrResume: () => Promise<void>;
  adjustTargetWpm: (deltaWpm: number, immediate?: boolean) => Promise<void>;
  setTargetWpmDirect: (targetWpm: number, immediate?: boolean) => Promise<void>;
  setSilenceMode: (mode: SilenceMode) => Promise<void>;
  setSpeedBounds: (minSpeed: number, maxSpeed: number, immediate?: boolean) => Promise<void>;
  triggerSlowRecap: () => boolean;
}

export interface RuntimeMessageTarget extends PlaybackSessionActionTarget {
  isOrphaned: () => boolean;
  hasActivePlayback: () => boolean;
  clearManualOverride: () => VideoTelemetry;
  handleCommand: (command: TodayJrCommand) => boolean;
  getSettings: () => TodayJrSettings;
  teardown: (resetRate?: boolean) => void;
}

export interface SessionRuntimeHandlerOptions {
  session: RuntimeMessageTarget;
  isSubframe: boolean;
  canHandleTelemetry: () => boolean;
  canReplyImmediateTelemetry: () => boolean;
  telemetryDelayMs: number;
  canHandleActions: () => boolean;
  supportGenericTeardown?: boolean;
}

/**
 * Maps `PlaybackSession` action methods onto `PlayerPill` UI callbacks cleanly.
 */
export function createSessionPillCallbacks(session: PlaybackSessionActionTarget): PillCallbacks {
  return {
    onToggleEnabled: () => {
      void session.toggleEnabledOrResume();
    },
    onAdjustWpm: (deltaWpm, immediate = false) => {
      void session.adjustTargetWpm(deltaWpm, immediate);
    },
    onSetTargetWpm: (targetWpm, immediate = false) => {
      void session.setTargetWpmDirect(targetWpm, immediate);
    },
    onSelectSilenceMode: (mode) => {
      void session.setSilenceMode(mode);
    },
    onSetSpeedBounds: (minSpeed, maxSpeed, immediate = false) => {
      void session.setSpeedBounds(minSpeed, maxSpeed, immediate);
    },
    onTriggerSlowRecap: () => {
      session.triggerSlowRecap();
    },
    onApplyFitToTime: (targetRemainingSec) => session.applyFitToTime(targetRemainingSec),
    onClearFitToTime: () => {
      session.clearFitToTime();
    },
    onSearchTranscript: (query, maxResults) => session.searchActiveTranscript(query, maxResults),
    onSeekToTime: (timeSec) => session.seekToTranscriptTime(timeSec),
  };
}

/**
 * Routes Fit-to-Time and Transcript Search runtime messages to an active `PlaybackSession`.
 */
export function handleSessionActionMessage(
  session: PlaybackSessionActionTarget,
  message: RuntimeMessage,
  sendResponse: (response?: unknown) => void,
): boolean {
  if (message.type === 'TJ_FIT_TO_TIME') {
    const fitResult = session.applyFitToTime(message.targetRemainingSec);
    sendResponse({
      ok: Boolean(fitResult),
      fitResult,
      telemetry: session.buildTelemetry(),
    });
    return true;
  }

  if (message.type === 'TJ_CLEAR_FIT_TO_TIME') {
    session.clearFitToTime();
    sendResponse({ ok: true, telemetry: session.buildTelemetry() });
    return true;
  }

  if (message.type === 'TJ_SEARCH_TRANSCRIPT') {
    sendResponse({
      result: session.searchActiveTranscript(message.query, message.maxResults),
    });
    return true;
  }

  if (message.type === 'TJ_SEEK_VIDEO') {
    const ok = session.seekToTranscriptTime(message.timeSec);
    sendResponse({ ok, telemetry: session.buildTelemetry() });
    return true;
  }

  return false;
}

/**
 * Builds the unified `runtime.onMessage` handler for YouTube and generic HTML5 isolated-world
 * scripts, guarding multi-frame `TJ_COMMAND` broadcasts so inactive/unfocused subframes do not
 * duplicate shortcut execution.
 */
export function createSessionRuntimeMessageHandler(options: SessionRuntimeHandlerOptions) {
  const {
    session,
    isSubframe,
    canHandleTelemetry,
    canReplyImmediateTelemetry,
    telemetryDelayMs,
    canHandleActions,
    supportGenericTeardown = false,
  } = options;

  return function handleRuntimeMessage(
    message: RuntimeMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean {
    if (session.isOrphaned() || !message || typeof message.type !== 'string') {
      return false;
    }

    if (supportGenericTeardown && message.type === 'TJ_TEARDOWN_GENERIC') {
      session.teardown(true);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'TJ_GET_TELEMETRY') {
      if (canReplyImmediateTelemetry()) {
        sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        return false;
      }
      if (!canHandleTelemetry()) {
        return false;
      }
      window.setTimeout(() => {
        if (!session.isOrphaned()) {
          sendResponse({ telemetry: session.buildTelemetry(), settings: session.getSettings() });
        }
      }, telemetryDelayMs);
      return true;
    }

    if (!canHandleActions()) {
      return false;
    }

    if (message.type === 'TJ_CLEAR_MANUAL_OVERRIDE') {
      sendResponse({ telemetry: session.clearManualOverride() });
      return false;
    }

    if (message.type === 'TJ_COMMAND') {
      if (isSubframe && !session.hasActivePlayback() && !document.hasFocus()) {
        return false;
      }
      if (!session.handleCommand(message.command)) {
        return false;
      }
      sendResponse({ ok: true });
      return false;
    }

    if (handleSessionActionMessage(session, message, sendResponse)) {
      return false;
    }

    return false;
  };
}
