/**
 * Which parts of a track one listening session really heard, for the
 * listening heat map. Shared by the listening page (which builds the map) and
 * the server (which re-checks it), and free of imports so the browser bundle
 * can use it.
 *
 * The page splits the track into slots and counts how many times audio
 * actually played through each one; seeks and clicks move the playhead but
 * never mark a slot (see listen-tracker.ts). It sends the result as a short
 * list of runs, the whole session's map each time, so a resent or repeated
 * beacon changes nothing.
 */

/** The page's resolution: a slot is heard once audio played through it. */
export const HEARD_SLOT_MS = 250;

/**
 * Passes are counted up to this: "heard once" or "heard again". The heat map
 * needs nothing finer, and a smaller number tells less about the listener.
 */
export const MAX_HEARD_PASSES = 2;

/**
 * At most this many runs per session, which keeps a beacon well under its
 * 2 KB limit. A listener who jumps around more than this keeps the longest
 * runs: the map can show less than was heard, never more.
 */
export const MAX_HEARD_RUNS = 32;

/** A stretch heard the same number of times: start and end in ms, and the passes. */
export type HeardRun = readonly [startMs: number, endMs: number, passes: number];

/**
 * Slack, as a share of the track, between the player's length and the
 * stored one, as for listen depth (depth.ts).
 */
export const LENGTH_TOLERANCE_RATIO = 0.02;

/**
 * Turns per-slot pass counts into runs, at most MAX_HEARD_RUNS of them. The
 * browser's length is rarely a whole number of milliseconds and the server
 * refuses a whole report over one that is not, so the end is rounded.
 */
export function encodeHeardRuns(passes: ArrayLike<number>, durationMs: number): HeardRun[] {
  const trackEnd = Math.ceil(durationMs);
  const runs: HeardRun[] = [];
  let slot = 0;
  while (slot < passes.length) {
    const level = Math.min(MAX_HEARD_PASSES, passes[slot] ?? 0);
    let end = slot + 1;
    while (end < passes.length && Math.min(MAX_HEARD_PASSES, passes[end] ?? 0) === level) end += 1;
    if (level > 0) {
      runs.push([slot * HEARD_SLOT_MS, Math.min(end * HEARD_SLOT_MS, trackEnd), level]);
    }
    slot = end;
  }
  if (runs.length <= MAX_HEARD_RUNS) return runs;
  return runs
    .map((run, index) => ({ run, index }))
    .sort((a, b) => b.run[1] - b.run[0] - (a.run[1] - a.run[0]) || a.index - b.index)
    .slice(0, MAX_HEARD_RUNS)
    .sort((a, b) => a.index - b.index)
    .map(({ run }) => run);
}

/** Heard time counting every pass: a stretch heard twice counts twice. */
export function heardWeightMs(runs: readonly HeardRun[]): number {
  return runs.reduce((sum, [start, end, passes]) => sum + (end - start) * passes, 0);
}

/**
 * The share as a spreadsheet cell. Empty for a play whose share nobody knows
 * (an older one without its parts): a 0 would pull down the sheet's average.
 */
export function heardCell(plays: number, percent: number): string {
  return plays > 0 && percent === 0 ? "" : String(percent);
}

/**
 * The share of the track these runs cover, in whole percent. Each part counts
 * once, however often it played. Anything heard is at least 1, so a play
 * never reads as "0%". At most 99: "to the end" is the `complete` milestone
 * (depth.ts), and depthPercent gives it 100.
 *
 * `durationMs` is the length of the file that played where it is known: the
 * artist's own number for a track can be wrong. A track is at least as long as
 * the last part heard of it.
 */
export function heardPercent(
  runs: readonly HeardRun[] | null,
  durationMs: number | null | undefined,
): number {
  if (!runs || !durationMs || durationMs <= 0) return 0;
  const heardMs = runs.reduce((sum, [start, end]) => sum + (end - start), 0);
  if (heardMs <= 0) return 0;
  const lengthMs = runs.reduce((length, [, end]) => Math.max(length, end), durationMs);
  return Math.min(99, Math.max(1, Math.floor((100 * heardMs) / lengthMs)));
}

export interface HeardContext {
  /** The session counts as a play: more than 5 seconds heard (play.ts). */
  played: boolean;
  /**
   * The visit's listened time as the page reports it. Not the accepted time
   * of planBeacon: that one stops at the track's length plus 10 %, and would
   * refuse everyone who played the track twice.
   */
  reportedListenedMs: number;
  /** Time since the page rendered (listeningWallClockMs): nobody listens longer. */
  wallClockMs: number;
  trackDurationMs: number | null;
  /** The weight of the map already stored for the session, 0 when none. */
  storedWeightMs: number;
}

/**
 * The map to store for a session, or null to keep what is stored. A map
 * counts only when:
 * - the session really started playing;
 * - its runs are in order, do not overlap and lie within the track;
 * - all it claims, every pass counted, fits in the reported listened time,
 *   give or take the slot rounding at the edges of each run, and that time
 *   has really passed since the page rendered;
 * - it is not older than the stored one (beacons can arrive out of order).
 */
export function planHeard(
  runs: readonly HeardRun[] | undefined,
  context: HeardContext,
): HeardRun[] | null {
  if (!runs || runs.length === 0 || !context.played) return null;
  if (context.reportedListenedMs > context.wallClockMs) return null;
  let previousEnd = 0;
  for (const [start, end, passes] of runs) {
    if (start < previousEnd || end <= start) return null;
    if (!Number.isInteger(passes) || passes < 1 || passes > MAX_HEARD_PASSES) return null;
    previousEnd = end;
  }
  if (
    context.trackDurationMs !== null &&
    context.trackDurationMs > 0 &&
    previousEnd > context.trackDurationMs * (1 + LENGTH_TOLERANCE_RATIO) + HEARD_SLOT_MS
  ) {
    return null;
  }
  const weight = heardWeightMs(runs);
  // Each pass over a run may round out by one slot at either edge.
  const rounding = runs.reduce((sum, [, , passes]) => sum + passes * 2 * HEARD_SLOT_MS, 0);
  if (weight > context.reportedListenedMs + rounding) return null;
  if (weight < context.storedWeightMs) return null;
  return runs.map(([start, end, passes]) => [start, end, passes] as const);
}
