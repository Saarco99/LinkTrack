/**
 * What a listener may hear besides the shorts (issue #336). None of it stops
 * a recording. It keeps the pool to listening: a program that fetches tracks
 * gets few of them, and an admin sees it. Sending the sound slowly is not one
 * of the rules: Chrome plays nothing before it has about a minute of an MP3.
 */

/** Different full tracks for one listener in a day (UTC): about four hours of music. */
export const FULL_TRACKS_A_DAY = 40;

/**
 * From here on a track counts as one of them: about a minute at 128 kbit/s,
 * which Chrome loads before it plays anything. More than this would leave out
 * whole tracks of a low bitrate.
 */
export const FULL_FROM_BYTES = 1_000_000;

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
