import { audioLimits } from "./audio";

/*
 * The short of a pool track: the 45 seconds that its artist chose for
 * people to hear first (ADR-0008, section 2). Starts are full seconds, as the
 * artist picks them.
 */

export const CLIP_SECONDS = 45;

/** The latest second the short may start at; 0 for a track that is no longer than it. */
export function lastClipStart(durationMs: number | null): number {
  if (durationMs === null) return audioLimits.maxDurationMs / 1000;
  return Math.max(0, Math.floor(durationMs / 1000) - CLIP_SECONDS);
}

/** What is heard of a track, wherever its short was set to start. */
export function clipWindow(
  startSeconds: number,
  durationMs: number | null,
): { startSeconds: number; seconds: number } {
  const start = Math.min(startSeconds, lastClipStart(durationMs));
  const left = durationMs === null ? CLIP_SECONDS : durationMs / 1000 - start;
  return { startSeconds: start, seconds: Math.min(CLIP_SECONDS, left) };
}

/**
 * In the address of a short whose file is not there: the server cuts it out of
 * the lighter copy. It names the start and the upload, so that another part, or
 * another upload, never comes out of the same address.
 */
export const cutVersion = (startSeconds: number, audioId: string): string =>
  `cut-${startSeconds}-${audioId.slice(0, 8)}`;

/** The start to offer the artist: the track's best moment, else where its loudest part begins. */
export function firstClipStart(track: {
  durationMs: number | null;
  highlightSeconds: number | null;
  peaks: readonly number[] | null;
}): number {
  const last = lastClipStart(track.durationMs);
  if (track.highlightSeconds !== null) return Math.min(track.highlightSeconds, last);
  const levels = track.peaks ?? [];
  if (track.durationMs === null || last === 0 || levels.length === 0) return 0;
  const levelsASecond = (levels.length * 1000) / track.durationMs;
  const sums = [0];
  for (const level of levels) sums.push((sums.at(-1) ?? 0) + level);
  const loudness = (second: number) => {
    const from = Math.round(second * levelsASecond);
    const to = Math.min(levels.length, Math.round((second + CLIP_SECONDS) * levelsASecond));
    return to > from ? ((sums[to] ?? 0) - (sums[from] ?? 0)) / (to - from) : 0;
  };
  let best = 0;
  for (let second = 1; second <= last; second += 1) {
    // Two parts that are as loud can differ in the last digit.
    if (loudness(second) > loudness(best) + 1e-6) best = second;
  }
  return best;
}
