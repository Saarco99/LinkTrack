import { audioLimits } from "./audio";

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
 * which is how the pool sends them. Chrome loads a little more than this before
 * it plays anything (1.02 MB, measured 2026-12-31), so asking for a track counts
 * it. More than this would leave that out, and whole tracks of a low bitrate.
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

/**
 * In the address of a full track that has no copy for the pool: the file that
 * listeners get of the upload elsewhere. The copy has a version of its own, so
 * that no address ever gives the bytes of two files.
 */
export const uploadVersion = (audioId: string): string => `upload-${audioId.slice(0, 8)}`;

/**
 * A page that was opened before the copy was there goes on with the other file
 * for this long, the longest a track may be. Then it asks for the track again.
 */
export const OLD_FILE_KEPT_MS = audioLimits.maxDurationMs;
