/*
 * What a phone's lock screen and control centre get about the track that plays.
 * Pure, so the rules are tested without a browser.
 */

/** Phones jump this far with their own back and forward buttons, unless they ask otherwise. */
const SKIP_SECONDS = 10;

export interface LockScreenPosition {
  duration: number;
  position: number;
  playbackRate: number;
}

/**
 * The length and place in seconds, for `setPositionState`. Null while the length
 * is unknown: browsers refuse a position past the end, or no length at all.
 */
export function lockScreenPosition(
  positionMs: number,
  durationMs: number,
): LockScreenPosition | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const position = Math.min(durationMs, Math.max(0, positionMs));
  return { duration: durationMs / 1000, position: position / 1000, playbackRate: 1 };
}

/** Where the phone's back or forward button lands, within the track. */
export function skipTarget(
  positionMs: number,
  durationMs: number,
  direction: "forward" | "backward",
  offsetSeconds: number = SKIP_SECONDS,
): number {
  const step = offsetSeconds * 1000 * (direction === "forward" ? 1 : -1);
  const target = Math.max(0, positionMs + step);
  return durationMs > 0 ? Math.min(durationMs, target) : target;
}
