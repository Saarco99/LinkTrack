import { LEVELS_PER_SECOND } from "./windows";

/*
 * Short marks can only be read when the windows are cut from the leaked file
 * at the right places. A re-encoded or trimmed copy starts a little earlier or
 * later than the original, so the loudness of both is laid over each other to
 * find how much.
 */

/** Loudness in steps of a third of a decibel above -85 dB, one byte a slice. */
export type Outline = Uint8Array;

export const OUTLINE_STEPS_PER_DB = 3;
const SILENCE_DB = -85;
/** Ten minutes are plenty to lay a whole track over another, and bound the size. */
const MAX_SLICES = 10 * 60 * LEVELS_PER_SECOND;

/** The first search works on half-seconds, which makes it a hundred times shorter. */
const COARSE = 10;
/** Music repeats, so a few places look alike until they are compared closely. */
const PLACES_TO_REFINE = 8;
const MIN_OVERLAP = 25 * LEVELS_PER_SECOND;
/** Of the shorter of the two. Short overlaps look alike by chance. */
const MIN_OVERLAP_SHARE = 0.5;
/** The same master gives 0.9 or more even as a poor MP3; another track stays near 0. */
const MIN_LIKENESS = 0.7;

export interface Place {
  /** Slices the copy is behind the original: positive when it starts later. */
  offset: number;
  /** 1 when both rise and fall alike; 0 when they have nothing in common. */
  likeness: number;
}

export function outlineOf(loudness: ArrayLike<number>): Outline {
  const outline = new Uint8Array(Math.min(loudness.length, MAX_SLICES));
  for (let index = 0; index < outline.length; index += 1) {
    const db = 10 * Math.log10(Math.max(loudness[index] ?? 0, 1e-12));
    outline[index] = Math.round(Math.max(0, db - SILENCE_DB) * OUTLINE_STEPS_PER_DB);
  }
  return outline;
}

export const packOutline = (outline: Outline): string => Buffer.from(outline).toString("base64");
export const unpackOutline = (packed: string): Outline =>
  Uint8Array.from(Buffer.from(packed, "base64"));

function coarse(outline: Outline): Float64Array {
  return Float64Array.from({ length: Math.floor(outline.length / COARSE) }, (_, block) => {
    let sum = 0;
    for (let index = block * COARSE; index < (block + 1) * COARSE; index += 1) {
      sum += outline[index] ?? 0;
    }
    return sum / COARSE;
  });
}

/** Pearson's correlation of the part where both have sound to compare. */
function likeness(
  copy: ArrayLike<number>,
  original: ArrayLike<number>,
  offset: number,
  minOverlap: number,
): number {
  const from = Math.max(0, offset);
  const to = Math.min(copy.length, original.length + offset);
  const count = to - from;
  if (count < minOverlap) return 0;
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  for (let index = from; index < to; index += 1) {
    const a = copy[index] ?? 0;
    const b = original[index - offset] ?? 0;
    sumA += a;
    sumB += b;
    sumAA += a * a;
    sumBB += b * b;
    sumAB += a * b;
  }
  const spread = (count * sumAA - sumA * sumA) * (count * sumBB - sumB * sumB);
  return spread > 0 ? (count * sumAB - sumA * sumB) / Math.sqrt(spread) : 0;
}

/**
 * Where `copy` lies against `original`, the best place first. Empty when it
 * is not the same music, or too little of it.
 */
export function findOffsets(copy: Outline, original: Outline): Place[] {
  const copyBlocks = coarse(copy);
  const originalBlocks = coarse(original);
  const places: Place[] = [];
  const shorter = Math.min(copy.length, original.length);
  const minOverlap = Math.max(MIN_OVERLAP, shorter * MIN_OVERLAP_SHARE);
  const minBlocks = Math.ceil(minOverlap / COARSE);
  for (
    let offset = minBlocks - originalBlocks.length;
    offset <= copyBlocks.length - minBlocks;
    offset += 1
  ) {
    places.push({ offset, likeness: likeness(copyBlocks, originalBlocks, offset, minBlocks) });
  }
  places.sort((a, b) => b.likeness - a.likeness);

  const refined = places.slice(0, PLACES_TO_REFINE).map((place) => {
    let best: Place = { offset: place.offset * COARSE, likeness: -1 };
    for (let shift = -COARSE; shift <= COARSE; shift += 1) {
      const offset = place.offset * COARSE + shift;
      const alike = likeness(copy, original, offset, minOverlap);
      if (alike > best.likeness) best = { offset, likeness: alike };
    }
    return best;
  });
  return refined
    .sort((a, b) => b.likeness - a.likeness)
    .filter(
      (place, index, all) =>
        place.likeness >= MIN_LIKENESS &&
        all.findIndex((other) => other.offset === place.offset) === index,
    );
}

/** A copy played at another speed, with its outline back at the original's pace. */
export function atOriginalSpeed(copy: Outline, stretch: number): Outline {
  const length = Math.floor(copy.length / stretch);
  return Uint8Array.from({ length }, (_, index) => {
    const at = index * stretch;
    const before = copy[Math.floor(at)] ?? 0;
    const after = copy[Math.ceil(at)] ?? before;
    return Math.round(before + (after - before) * (at - Math.floor(at)));
  });
}
