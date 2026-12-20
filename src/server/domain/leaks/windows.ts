/*
 * Where the short marks of a download go. Only a few windows of about two
 * seconds change; everything between them stays as the artist exported it.
 *
 * The mark moves the level of each band between 860 and 4,300 Hz up or down by
 * a hair, so it is always the same distance below the sound that hides it:
 * the quieter the window, the quieter the mark. A window without sound in that
 * range cannot carry anything, so silence and a bare sub-bass are passed over.
 */

/** Levels are measured in slices of 50 ms. */
export const LEVELS_PER_SECOND = 20;

/** One step of the marking program, at the rate it always works in. */
const PROGRAM_FRAME_SECONDS = 1024 / 44_100;
/**
 * Whole steps, so no step reaches from one window into the next. With half a
 * step more or less, the sound of one window would leak into the other's edge.
 */
export const WINDOW_SECONDS = 86 * PROGRAM_FRAME_SECONDS;

/**
 * How many windows to try. Four are enough for most tracks with quiet parts;
 * a dense, loud master hides the mark better from the program too and needs
 * more. Each copy gets the fewest that can be read back.
 */
export const WINDOW_COUNTS = [4, 6, 8, 12] as const;

/** Midrange quieter than this, in dB below full scale, does not outlive an MP3. */
export const MIN_MIDRANGE_DB = -60;
/** How much of a window may be quieter than that, such as the gap before a drop. */
const MAX_EMPTY_SHARE = 0.05;
/** Encoders add, move or cut sound at both ends of a file. */
const EDGE_SECONDS = 1;
const GAP_SECONDS = 1;

/** The average power of each slice of 50 ms, where 1 is full scale. */
export interface SoundLevels {
  loudness: Float64Array;
  /** Only what sounds between 860 and 4,300 Hz, where the mark lives. */
  midrange: Float64Array;
}

function runningSums(values: ArrayLike<number>, of: (value: number) => number): Float64Array {
  const sums = new Float64Array(values.length + 1);
  for (let index = 0; index < values.length; index += 1) {
    sums[index + 1] = (sums[index] ?? 0) + of(values[index] ?? 0);
  }
  return sums;
}

/**
 * The start, in seconds, of the quietest usable window in each of `count`
 * equal parts of the track. A part without one gets its window elsewhere; null
 * when the track has no room for `count` of them. Pure and without chance, so
 * one file always gives the same windows.
 */
export function chooseWindows(levels: SoundLevels, count: number): number[] | null {
  const slices = levels.loudness.length;
  const length = Math.ceil(WINDOW_SECONDS * LEVELS_PER_SECOND);
  const first = EDGE_SECONDS * LEVELS_PER_SECOND;
  const last = slices - first - length;
  if (last < first) return null;

  const floor = 10 ** (MIN_MIDRANGE_DB / 10);
  const power = runningSums(levels.loudness, (value) => value);
  const empty = runningSums(levels.midrange, (value) => (value < floor ? 1 : 0));
  const over = (sums: Float64Array, start: number) =>
    (sums[start + length] ?? 0) - (sums[start] ?? 0);

  const chosen: number[] = [];
  const apart = length + GAP_SECONDS * LEVELS_PER_SECOND;
  const quietest = (from: number, to: number): number | null => {
    let best: number | null = null;
    let bestPower = Infinity;
    for (let start = from; start <= to; start += 1) {
      if (over(empty, start) > length * MAX_EMPTY_SHARE) continue;
      const windowPower = over(power, start);
      if (windowPower >= bestPower) continue;
      if (chosen.some((other) => Math.abs(other - start) < apart)) continue;
      best = start;
      bestPower = windowPower;
    }
    return best;
  };

  const usable = slices - 2 * first;
  for (let part = 0; part < count; part += 1) {
    const from = first + Math.floor((usable * part) / count);
    const to = first + Math.floor((usable * (part + 1)) / count) - length;
    const start = quietest(from, to);
    if (start !== null) chosen.push(start);
  }
  while (chosen.length < count) {
    const start = quietest(first, last);
    if (start === null) return null;
    chosen.push(start);
  }
  return chosen.sort((a, b) => a - b).map((start) => start / LEVELS_PER_SECOND);
}
