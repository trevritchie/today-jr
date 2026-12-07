/**
 * Formats seconds as a playback clock (`10:42` or `1:04:18`).
 */
export function formatClockRemaining(sec: number): string {
  const abs = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const remSec = abs % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
  }
  return `${mins}:${String(remSec).padStart(2, '0')}`;
}

/**
 * Formats a compact duration delta (`45s`, `3m 33s`, `1h 42m`), preserving sign.
 */
export function formatCompactSaved(sec: number): string {
  const safe = Number.isFinite(sec) ? sec : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(Math.round(safe));
  if (abs < 60) return `${sign}${abs}s`;
  if (abs < 3600) {
    const mins = Math.floor(abs / 60);
    const rem = abs % 60;
    return rem === 0 ? `${sign}${mins}m` : `${sign}${mins}m ${rem}s`;
  }
  const totalMins = Math.round(abs / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins === 0 ? `${sign}${hrs}h` : `${sign}${hrs}h ${mins}m`;
}

/**
 * Formats cumulative time saved for the compact popup stats bar (`24m`, `2h 15m`, `14.5h`).
 */
export function formatShortStat(sec: number): string {
  const safe = Number.isFinite(sec) ? sec : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(Math.round(safe));
  if (abs < 60) return `${sign}${abs}s`;
  if (abs < 600) {
    const mins = Math.floor(abs / 60);
    const rem = abs % 60;
    return rem === 0 ? `${sign}${mins}m` : `${sign}${mins}m ${rem}s`;
  }
  if (abs < 3600) {
    return `${sign}${Math.round(abs / 60)}m`;
  }
  if (abs < 36000) {
    const totalMins = Math.round(abs / 60);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return mins === 0 ? `${sign}${hrs}h` : `${sign}${hrs}h ${mins}m`;
  }
  const hoursStr = (abs / 3600).toFixed(1).replace(/\.0$/, '');
  return `${sign}${hoursStr}h`;
}

/**
 * Formats remaining time saved/added relative to 1.0x (`-3m 33s` saved or `+1m 10s` slowed).
 */
export function formatSavedDeltaLabel(savedSec: number): string {
  if (!Number.isFinite(savedSec)) return '0s';
  if (savedSec >= 1) return `-${formatCompactSaved(savedSec)}`;
  if (savedSec <= -1) return `+${formatCompactSaved(Math.abs(savedSec))}`;
  return '0s';
}

/**
 * Formats projected finish wall-clock time (`1:31 PM`).
 */
export function formatFinishTime(remainingWallSec: number, nowMs = Date.now()): string {
  const safeRem = Number.isFinite(remainingWallSec) ? Math.max(0, remainingWallSec) : 0;
  return new Date(nowMs + safeRem * 1000).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}
