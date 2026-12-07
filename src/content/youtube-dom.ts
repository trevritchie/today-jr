import { UiTheme } from '../core/types';
import { isEditableEventTarget as isDomEditableTarget } from '../shared/dom-helpers';

/**
 * Returns true when running on a YouTube `/embed/...` player page.
 */
export function isYouTubeEmbedPage(pathname = window.location.pathname): boolean {
  return pathname === '/embed' || pathname.startsWith('/embed/');
}

/**
 * Extracts the video ID from `/embed/<videoId>`, returning `null` for playlist embeds (`videoseries`).
 */
export function getEmbedVideoId(pathname = window.location.pathname): string | null {
  if (!isYouTubeEmbedPage(pathname)) return null;
  const rest = pathname.slice('/embed/'.length);
  if (!rest) return null;
  const rawId = rest.split('/')[0]?.trim() ?? '';
  if (!rawId || rawId.toLowerCase() === 'videoseries') return null;
  return rawId;
}

/**
 * Returns the active `/watch?v=...` or `/embed/<id>` video ID, or `null` elsewhere.
 */
export function getWatchVideoId(
  pathname = window.location.pathname,
  search = window.location.search,
): string | null {
  if (pathname === '/watch') {
    const v = new URLSearchParams(search).get('v');
    return v && v.trim() ? v.trim() : null;
  }
  if (isYouTubeEmbedPage(pathname)) {
    return getEmbedVideoId(pathname);
  }
  return null;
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
  return isDomEditableTarget(target, '#search-input, ytd-commentbox');
}
