import { numbers } from "./wheel";

/**
 * Whether the "best moment" lies inside the audio people hear. The artist
 * types it for the track, but the uploaded file can be a shorter version, and
 * jumping past its end would end the music at once. A length that is not
 * known (null or 0) hides nothing.
 */
export function bestMomentInside(seconds: number, durationMs: number | null): boolean {
  return !durationMs || seconds * 1000 < durationMs;
}

/**
 * Whether a jump asked for before the length was known would land past the
 * end, now that the file has loaded. Then the music plays on from where it is.
 */
export function jumpsPastEnd(targetMs: number, loadedSeconds: number): boolean {
  return Number.isFinite(loadedSeconds) && targetMs >= loadedSeconds * 1000;
}

/** Four hours, the longest track the form takes. */
const LONGEST_SECONDS = 4 * 60 * 60;

const lastMoment = (lengthSeconds: number | null) => (lengthSeconds || LONGEST_SECONDS) - 1;

/** The minutes and seconds to pick from; the last minute of a track can be a short one. */
export function momentRange(seconds: number, lengthSeconds: number | null) {
  const last = lastMoment(lengthSeconds);
  const lastMinute = Math.floor(last / 60);
  return {
    minutes: numbers(0, lastMinute),
    seconds: numbers(0, Math.floor(seconds / 60) === lastMinute ? last % 60 : 59),
  };
}

/** The moment after one wheel turned, never past the end of the track. */
export function turnMoment(
  from: number,
  to: { minutes?: number; seconds?: number },
  lengthSeconds: number | null,
): number {
  const { minutes = Math.floor(from / 60), seconds = from % 60 } = to;
  return Math.min(minutes * 60 + seconds, lastMoment(lengthSeconds));
}
