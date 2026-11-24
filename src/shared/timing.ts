/** Display helpers. Scoring never uses these; it uses elapsed monotonic time. */

export function remainingMs(deadline: number, now: number): number {
  return Math.max(0, deadline - now);
}

/** Whole seconds shown to the player: 5000ms -> 5, 4001ms -> 5, 4000ms -> 4, 0 -> 0. */
export function displaySeconds(remaining: number): number {
  return Math.max(0, Math.ceil(remaining / 1000));
}

export function remainingFraction(remaining: number, duration: number): number {
  if (duration <= 0) return 0;
  return Math.min(1, Math.max(0, remaining / duration));
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}:${seconds.toFixed(3).padStart(6, '0')}`;
}

export function parseTimestamp(text: string): number | null {
  const trimmed = text.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const m = /^(\d+):(\d{1,2}(?:\.\d{1,3})?)$/.exec(trimmed);
  if (!m) return null;
  const seconds = Number(m[2]);
  if (seconds >= 60) return null;
  return Math.round((Number(m[1]) * 60 + seconds) * 1000);
}
