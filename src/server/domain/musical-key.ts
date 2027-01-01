/*
 * A track's key is free text. This understands the ways people write one:
 * "Am", "A minor", "F# major", "G♭", and the two wheels of numbers that DJ
 * programs show, 8A (Camelot) and 1m (Open Key).
 */

/** A place on the wheel of keys: neighbours mix well. 8 and minor is A minor. */
export interface KeyPlace {
  /** 1 to 12. */
  number: number;
  minor: boolean;
}

const NOTES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const WHEEL = /^0?(1[0-2]|[1-9]) ?([abdm])$/;
const WRITTEN = /^([a-g]) ?(#|b|sharp|flat)?(?: |-)?(m|min|minor|maj|major)?$/;

/** Null for a text that says no key. */
export function keyPlaceOf(text: string): KeyPlace | null {
  const trimmed = text.trim().replaceAll("♯", "#").replaceAll("♭", "b");
  // A capital M alone is how musicians shorten major.
  const plain = trimmed.replace(/M$/, "maj").toLowerCase().replaceAll(/\s+/g, " ");
  const wheel = WHEEL.exec(trimmed.toLowerCase());
  if (wheel) {
    const [number, letter] = [Number(wheel[1]), wheel[2]];
    const minor = letter === "a" || letter === "m";
    // Open Key begins at C, where Camelot has its 8.
    const isOpenKey = letter === "d" || letter === "m";
    return { number: isOpenKey ? ((number + 6) % 12) + 1 : number, minor };
  }
  const written = WRITTEN.exec(plain);
  const note = NOTES[written?.[1] ?? ""];
  if (!written || note === undefined) return null;
  const sign = written[2];
  const shift = sign === "#" || sign === "sharp" ? 1 : sign ? -1 : 0;
  const minor = written[3] === "m" || written[3] === "min" || written[3] === "minor";
  // A minor key stands where the major key three steps above it does, and each
  // place on the wheel is a fifth, seven steps.
  const major = (note + shift + (minor ? 3 : 0) + 12) % 12;
  return { number: ((major * 7 + 7) % 12) + 1, minor };
}

/** Around the wheel, and minor before major at each place. */
export const keyOrder = ({ number, minor }: KeyPlace): number => number * 2 + (minor ? 0 : 1);
