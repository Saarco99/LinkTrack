/**
 * When a listen counts as a play, everywhere in LinkTrack: the dashboard, the
 * Sent page, campaign and track results, warmth, digests, exports and play
 * limits all count the `play_start` events and `plays` totals that follow
 * this rule. Shared by the listening page (which sends `play_start` only once
 * it holds) and planBeacon (which re-checks it), and free of imports so the
 * browser bundle can use it.
 *
 * Listened time is audio that really played in the visit, on that track:
 * seeks and wall-clock time do not count, pauses add up. Pressing play and
 * stopping after a few seconds is an open, not a play (maintainer decision,
 * 2026-12-22).
 */

/** "More than 5 seconds": a listen of exactly this long is not a play yet. */
export const PLAY_MIN_LISTENED_MS = 5000;

export function countsAsPlay(listenedMs: number): boolean {
  return listenedMs > PLAY_MIN_LISTENED_MS;
}
