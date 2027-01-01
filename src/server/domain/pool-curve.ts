import { partLength, partsHeard } from "./listening/heat-map";
import type { HeardRun } from "./listening/heard";

/*
 * Where listeners of the pool stop (issue #369). Everybody who played a track
 * is added once, with the parts they heard until they went on to something
 * else. Only how many heard each part is kept, never who heard which.
 */

/**
 * More than the 3 of a private link: the artist did not pick these listeners,
 * and they were told that an artist sees numbers only.
 */
export const CURVE_FROM = 10;

/** The 45 seconds that come first, and the track of those who went on to all of it. */
export const CURVE_KINDS = ["short", "full"] as const;
export type CurveKind = (typeof CURVE_KINDS)[number];

/** The parts of a sound that one person heard, or null when that is none of it. */
export function curveOf(
  runs: readonly HeardRun[],
  sound: { startMs: number; lengthMs: number },
): boolean[] | null {
  const inside = runs.flatMap(([start, end, passes]): HeardRun[] => {
    const from = Math.max(0, start - sound.startMs);
    const to = Math.min(sound.lengthMs, end - sound.startMs);
    return to > from ? [[from, to, passes]] : [];
  });
  const { heard } = partsHeard([inside], sound.lengthMs);
  return heard.includes(true) ? heard : null;
}

export interface CurvePart {
  startMs: number;
  endMs: number;
  /** People who heard it. */
  listeners: number;
}

export interface Curve {
  listeners: number;
  parts: CurvePart[];
  /** Where the number falls the most, or null when no place loses two people. */
  mostStop: { startMs: number; endMs: number; people: number } | null;
}

/** How long the stretch is in which the most people stop, as a share of the whole. */
const STRETCH = 0.1;
/** One person who leaves says nothing about the music. */
const STOP_FROM = 2;

/** What the artist sees of the totals, with the times of the track. */
export function readCurve(
  { listeners, heard }: { listeners: number; heard: readonly number[] },
  sound: { startMs: number; lengthMs: number },
): Curve {
  const partMs = partLength(sound.lengthMs);
  const parts = heard.map((people, index) => ({
    startMs: sound.startMs + index * partMs,
    endMs: sound.startMs + Math.min(sound.lengthMs, (index + 1) * partMs),
    listeners: people,
  }));
  return { listeners, parts, mostStop: mostStopIn(parts) };
}

function mostStopIn(parts: readonly CurvePart[]): Curve["mostStop"] {
  const wide = Math.max(1, Math.round(parts.length * STRETCH));
  const fall = (from: number, to: number) =>
    (parts[from]?.listeners ?? 0) - (parts[to]?.listeners ?? 0);
  let [first, last] = [0, 0];
  for (let to = 1; to < parts.length; to += 1) {
    const from = Math.max(0, to - wide);
    if (fall(from, to) > fall(first, last)) [first, last] = [from, to];
  }
  const people = fall(first, last);
  if (people < STOP_FROM) return null;
  // Only the stretch itself, without the even parts around it.
  while (fall(first, first + 1) <= 0) first += 1;
  while (fall(last - 1, last) <= 0) last -= 1;
  // They heard the part before it, and not the last one of it.
  return { startMs: parts[first]!.endMs, endMs: parts[last]!.endMs, people: fall(first, last) };
}
