/**
 * What a listener may hear besides the shorts (issue #336). None of it stops
 * a recording. It keeps the pool to listening: a program that fetches tracks
 * gets few of them, slowly, and an admin sees it.
 */

/** Different full tracks for one listener in a day (UTC): about four hours of music. */
export const FULL_TRACKS_A_DAY = 40;

/**
 * From here on a track counts as one of them. The short of a track without a
 * file of its own comes out of the full one, and is less: 45 seconds at 320
 * kbit/s are 1.8 MB.
 */
export const FULL_FROM_BYTES = 2_500_000;

/** Loads of a full track that nobody played are kept this long, for `HEAVY_TRACKS`. */
export const LOADS_KEPT_DAYS = 30;
/** An admin sees who got this many full tracks in that time and played less than half of them. */
export const HEAVY_TRACKS = 20;

/** An account hears the shorts alone for this long. */
export const SHORTS_ONLY_MS = 24 * 60 * 60 * 1000;

/** The text a listener agrees to. Another meaning is another number, and asks again. */
export const PROMISE_VERSION = 1;

export type FullTrackAccess =
  | { state: "open" }
  /** They have not agreed to the promise yet. */
  | { state: "promise" }
  | { state: "new_account" | "used_up"; until: Date };

export function fullTrackAccess(
  listener: { signedUpAt: Date; promiseVersion: number | null; fullTracksToday: number },
  now: Date,
): FullTrackAccess {
  const shortsUntil = new Date(listener.signedUpAt.getTime() + SHORTS_ONLY_MS);
  if (now < shortsUntil) return { state: "new_account", until: shortsUntil };
  if (listener.fullTracksToday >= FULL_TRACKS_A_DAY) {
    const until = new Date(now);
    until.setUTCHours(24, 0, 0, 0);
    return { state: "used_up", until };
  }
  return { state: listener.promiseVersion === PROMISE_VERSION ? "open" : "promise" };
}

/** Sent as fast as the connection allows: enough to start, and to jump a few times. */
const AT_ONCE_SECONDS = 60;
/** After it the sound comes this many times faster than it plays. */
const TIMES_PLAYING_SPEED = 2;
/** 128 kbit/s. A file whose length was read wrong never waits longer than for this. */
const SLOWEST_PLAYING = 16_000;

export type Pace = { bytesPerSecond: number; atOnce: number };

export function paceOf(fileBytes: number, durationMs: number): Pace | null {
  if (!(fileBytes > 0) || !(durationMs > 0)) return null;
  const playing = Math.max(SLOWEST_PLAYING, fileBytes / (durationMs / 1000));
  return { bytesPerSecond: playing * TIMES_PLAYING_SPEED, atOnce: playing * AT_ONCE_SECONDS };
}

/** What one listener already got of one track beyond its pace, at a moment. */
export type Ahead = { bytes: number; at: number };

/** Adds a piece that is about to go out, and says how long it has to wait. */
export function nextPiece(
  before: Ahead | undefined,
  pieceBytes: number,
  pace: Pace,
  now: number,
): { ahead: Ahead; waitMs: number } {
  const passed = before ? Math.max(0, now - before.at) / 1000 : 0;
  const left = Math.max(0, (before?.bytes ?? 0) - passed * pace.bytesPerSecond);
  const bytes = left + pieceBytes;
  const waitMs = Math.max(0, ((bytes - pace.atOnce) / pace.bytesPerSecond) * 1000);
  return { ahead: { bytes, at: now }, waitMs };
}
