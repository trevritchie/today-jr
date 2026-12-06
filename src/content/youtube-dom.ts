import { UiTheme } from '../core/types';

/**
 * Returns the active `/watch?v=...` video ID, or `null` outside watch pages.
 */
export function getWatchVideoId(): string | null {
  if (window.location.pathname !== '/watch') return null;
  const v = new URLSearchParams(window.location.search).get('v');
  return v && v.trim() ? v.trim() : null;
}

/**
 * Checks whether YouTube is currently playing an ad overlay/interruption.
 */
export function isAdShowing(): boolean {
  const player = document.getElementById('movie_player');
  if (!player) return false;
  return player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
}

/**
 * Checks whether YouTube's built-in hold-for-2x Speedmaster gesture is active.
 */
export function isSpeedmasterActive(): boolean {
  const player = document.getElementById('movie_player');
  if (player?.classList.contains('ytp-speedmaster-active')) return true;
  const overlay = document.querySelector('#movie_player .ytp-speedmaster-overlay');
  if (overlay instanceof HTMLElement) {
    const style = window.getComputedStyle(overlay);
    if (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      overlay.offsetParent !== null
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Detects YouTube's active Dark/Light theme from `<html dark>`.
 */
export function detectYouTubeTheme(): UiTheme {
  return document.documentElement.hasAttribute('dark') ? 'dark' : 'light';
}

/**
 * Checks whether a target lives inside an editable field (search, comments, inputs).
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], #search-input, ytd-commentbox'));
}
