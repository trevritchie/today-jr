export const YOUTUBE_ORIGIN = 'https://www.youtube.com';
export const YOUTUBE_ORIGIN_PATTERN = `${YOUTUBE_ORIGIN}/*`;
export const YOUTUBE_NOCOOKIE_ORIGIN = 'https://www.youtube-nocookie.com';
export const YOUTUBE_NOCOOKIE_ORIGIN_PATTERN = `${YOUTUBE_NOCOOKIE_ORIGIN}/*`;
export const YOUTUBE_ORIGINS = [YOUTUBE_ORIGIN, YOUTUBE_NOCOOKIE_ORIGIN] as const;
export const YOUTUBE_ORIGIN_PATTERNS = [
  YOUTUBE_ORIGIN_PATTERN,
  YOUTUBE_NOCOOKIE_ORIGIN_PATTERN,
] as const;

export interface SiteOriginInfo {
  origin: string;
  originPattern: string;
  hostname: string;
  siteKey: string;
}

const ORIGIN_PATTERN_RE = /^https?:\/\/[^/\s]+\/\*$/i;

/**
 * Returns true when `origin` matches YouTube Desktop or privacy-enhanced YouTube embeds.
 */
export function isYouTubeOrigin(origin: string): boolean {
  return origin === YOUTUBE_ORIGIN || origin === YOUTUBE_NOCOOKIE_ORIGIN;
}

/**
 * Returns true when `rawUrl` points to YouTube Desktop or privacy-enhanced YouTube embeds.
 */
export function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      isYouTubeOrigin(parsed.origin)
    );
  } catch {
    return false;
  }
}

function isDisallowedHostname(hostname: string, protocol: string, origin: string): boolean {
  const lower = hostname.toLowerCase();
  if (!lower || lower.includes('*') || lower.startsWith('.') || lower.endsWith('.')) {
    return true;
  }
  return isYouTubeOrigin(origin) || isYouTubeOrigin(`${protocol}//${lower}`);
}

/**
 * Normalizes a host permission pattern (`https://host/*`) to a portless Firefox-compatible
 * generic HTTP(S) origin pattern, rejecting wildcards, credentials, and built-in YouTube hosts.
 */
export function normalizeGenericOriginPattern(rawPattern: string): string | null {
  if (typeof rawPattern !== 'string') return null;
  const trimmed = rawPattern.trim();
  if (!trimmed || !ORIGIN_PATTERN_RE.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed.slice(0, -1));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (isDisallowedHostname(parsed.hostname, parsed.protocol, parsed.origin)) {
      return null;
    }
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}/*`;
  } catch {
    return null;
  }
}

/**
 * Converts an active tab URL into a canonical portless host origin pattern (`https://host/*`) and
 * per-site key (`site:host`), returning null for non-HTTP(S) pages, credentials, wildcards, and YouTube.
 */
export function normalizeSiteOriginPattern(rawUrl: string): SiteOriginInfo | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (isDisallowedHostname(parsed.hostname, parsed.protocol, parsed.origin)) {
      return null;
    }
    const hostname = parsed.hostname;
    return {
      origin: parsed.origin,
      originPattern: `${parsed.protocol}//${hostname.toLowerCase()}/*`,
      hostname,
      siteKey: `site:${hostname.toLowerCase()}`,
    };
  } catch {
    return null;
  }
}

/**
 * Normalizes a domain or URL typed by the user in Options (defaulting bare domains to `https://`).
 */
export function normalizeUserSiteInput(raw: string): SiteOriginInfo | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  const info = normalizeSiteOriginPattern(candidate);
  if (!info) {
    return null;
  }
  const host = info.hostname.toLowerCase();
  if (host !== 'localhost') {
    if (!host.includes('.') || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
      return null;
    }
  }
  return info;
}

/**
 * Filters origin permission patterns down to deduplicated safe generic HTTP(S) host patterns,
 * excluding wildcards, credentials, malformed entries, and built-in YouTube origins.
 */
export function filterGenericOriginPatterns(origins: readonly string[] | undefined): string[] {
  if (!Array.isArray(origins)) return [];
  const seen = new Set<string>();
  for (const raw of origins) {
    const normalized = normalizeGenericOriginPattern(raw);
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}
