export interface VideoCandidateMetrics {
  width: number;
  height: number;
  paused: boolean;
  ended: boolean;
  muted: boolean;
  volume: number;
  loop: boolean;
  duration: number;
  readyState: number;
  hasCurrentSrc: boolean;
  textTrackCount: number;
}

const MIN_PLAYER_WIDTH = 160;
const MIN_PLAYER_HEIGHT = 90;
const MAX_SHADOW_DEPTH = 4;
const MAX_ELEMENTS_SCANNED = 2500;

/**
 * Scores an HTML5 `<video>` candidate to pick the main watch player while ignoring tiny hero loops
 * and invisible decorative thumbnails. Returns `-1` for disqualified elements.
 */
export function scoreVideoCandidate(metrics: VideoCandidateMetrics): number {
  if (metrics.width < MIN_PLAYER_WIDTH || metrics.height < MIN_PLAYER_HEIGHT) {
    return -1;
  }
  if (metrics.readyState === 0 && !metrics.hasCurrentSrc) {
    return -1;
  }
  if (
    metrics.loop &&
    Number.isFinite(metrics.duration) &&
    metrics.duration > 0 &&
    metrics.duration < 15
  ) {
    return -1;
  }

  let score = Math.min(2000, Math.round((metrics.width * metrics.height) / 1000));
  if (!metrics.paused && !metrics.ended) score += 5000;
  if (!metrics.muted && metrics.volume > 0) score += 3000;
  if (metrics.textTrackCount > 0) score += 2000;
  if (Number.isFinite(metrics.duration) && metrics.duration >= 15) score += 1000;
  return score;
}

/**
 * Collects HTML5 `<video>` elements across the light DOM and open shadow roots safely.
 */
export function findAllVideos(root: Document | ShadowRoot = document): HTMLVideoElement[] {
  const seen = new Set<HTMLVideoElement>();
  const stack: Array<{ root: Document | ShadowRoot; depth: number }> = [{ root, depth: 0 }];
  let visited = 0;

  while (stack.length > 0 && visited < MAX_ELEMENTS_SCANNED) {
    const current = stack.pop();
    if (!current) break;

    for (const video of current.root.querySelectorAll('video')) {
      seen.add(video);
    }

    if (current.depth >= MAX_SHADOW_DEPTH) continue;

    for (const el of current.root.querySelectorAll('*')) {
      visited += 1;
      if (visited >= MAX_ELEMENTS_SCANNED) break;
      if (el.shadowRoot) {
        stack.push({ root: el.shadowRoot, depth: current.depth + 1 });
      }
    }
  }

  return Array.from(seen);
}

/**
 * Returns the highest-scoring visible HTML5 `<video>` element on the page, or `null`.
 */
export function selectPrimaryVideo(
  root: Document | ShadowRoot = document,
): HTMLVideoElement | null {
  const candidates = findAllVideos(root);
  let bestVideo: HTMLVideoElement | null = null;
  let bestScore = -1;

  for (const video of candidates) {
    const rect = video.getBoundingClientRect();
    const score = scoreVideoCandidate({
      width: rect.width,
      height: rect.height,
      paused: video.paused,
      ended: video.ended,
      muted: video.muted,
      volume: video.volume,
      loop: video.loop,
      duration: video.duration,
      readyState: video.readyState,
      hasCurrentSrc: Boolean((video.currentSrc || video.src || '').trim()),
      textTrackCount: video.textTracks?.length ?? 0,
    });
    if (score > bestScore) {
      bestScore = score;
      bestVideo = video;
    }
  }

  return bestVideo;
}

/**
 * Computes a stable session key for a generic HTML5 video so SPA source swaps re-init captions cleanly.
 */
export function buildGenericVideoKey(video: HTMLVideoElement): string {
  const src = (video.currentSrc || video.src || '').trim();
  if (src) return src;
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * Resolves a human-friendly title for the active generic HTML5 video.
 */
export function getGenericVideoTitle(video: HTMLVideoElement | null): string {
  const label = video?.getAttribute('aria-label') || video?.getAttribute('title') || '';
  const cleanedLabel = label.trim();
  if (cleanedLabel && !/^video player$/i.test(cleanedLabel)) {
    return cleanedLabel;
  }
  return document.title.trim() || window.location.hostname;
}
