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
