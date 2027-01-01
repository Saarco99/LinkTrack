import { describe, expect, it } from "vitest";
import { curveOf, readCurve } from "./pool-curve";

const short = { startMs: 30_000, lengthMs: 45_000 };
const heardSeconds = (curve: boolean[] | null) =>
  curve?.flatMap((heard, second) => (heard ? [second] : []));

describe("what one person adds", () => {
  it("is each part once, however often they heard it", () => {
    const once = curveOf([[30_000, 40_000, 1]], short);
    expect(once).toHaveLength(45);
    expect(heardSeconds(once)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(curveOf([[30_000, 40_000, 2]], short)).toEqual(once);
  });

  it("leaves out what they jumped over", () =>
    expect(
      heardSeconds(
        curveOf(
          [
            [30_000, 32_000, 1],
            [72_000, 75_000, 1],
          ],
          short,
        ),
      ),
    ).toEqual([0, 1, 42, 43, 44]));

  it("is nothing when they heard other parts of the track", () => {
    expect(curveOf([[0, 30_000, 1]], short)).toBeNull();
    expect(curveOf([[75_000, 90_000, 1]], short)).toBeNull();
    expect(curveOf([], short)).toBeNull();
  });

  it("takes the part of a listen that lies in the short", () =>
    expect(heardSeconds(curveOf([[0, 33_000, 1]], short))).toEqual([0, 1, 2]));
});

describe("what the artist reads", () => {
  /** So many seconds with each number of people. */
  const curve = (...steps: [people: number, seconds: number][]) => {
    const heard = steps.flatMap(([people, seconds]) => Array<number>(seconds).fill(people));
    return readCurve(
      { listeners: Math.max(...heard), heard },
      { startMs: 30_000, lengthMs: heard.length * 1000 },
    );
  };

  it("has the times of the track, not of the short", () => {
    const { parts } = curve([12, 45]);
    expect(parts[0]).toEqual({ startMs: 30_000, endMs: 31_000, listeners: 12 });
    expect(parts.at(-1)).toEqual({ startMs: 74_000, endMs: 75_000, listeners: 12 });
  });

  it("finds where the most people stop", () => {
    expect(curve([12, 10], [11, 15], [5, 20]).mostStop).toEqual({
      startMs: 55_000,
      endMs: 56_000,
      people: 6,
    });
    // They do not all leave in the same second.
    expect(curve([14, 10], [12, 1], [10, 1], [8, 33]).mostStop).toEqual({
      startMs: 40_000,
      endMs: 43_000,
      people: 6,
    });
  });

  it("names no place where nobody stops, or only one person", () => {
    expect(curve([12, 45]).mostStop).toBeNull();
    expect(curve([12, 20], [11, 25]).mostStop).toBeNull();
    // More and more people: some began in the middle.
    expect(curve([3, 20], [12, 25]).mostStop).toBeNull();
  });
});
