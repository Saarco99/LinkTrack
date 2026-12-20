import { describe, expect, it } from "vitest";
import {
  chooseWindows,
  LEVELS_PER_SECOND,
  MIN_MIDRANGE_DB,
  WINDOW_SECONDS,
  type SoundLevels,
} from "./windows";

const power = (db: number) => 10 ** (db / 10);

/** Levels of a made-up track from parts of [seconds, loudness in dB, midrange in dB]. */
function track(...parts: [seconds: number, loudness: number, midrange: number][]): SoundLevels {
  const spread = (pick: (part: [number, number, number]) => number) =>
    Float64Array.from(
      parts.flatMap((part) =>
        new Array<number>(part[0] * LEVELS_PER_SECOND).fill(power(pick(part))),
      ),
    );
  return { loudness: spread((part) => part[1]), midrange: spread((part) => part[2]) };
}

/** A window may reach this far into silence. */
const REACH = 0.1;
const LOUD = [-9, -18] as const;
const QUIET = [-25, -35] as const;

describe("chooseWindows", () => {
  it("takes the quiet break of each part of the track", () => {
    const levels = track([60, ...LOUD], [10, ...QUIET], [60, ...LOUD], [10, ...QUIET]);
    const [first = 0, second = 0] = chooseWindows(levels, 2) ?? [];
    expect(first).toBeGreaterThanOrEqual(60);
    expect(first + WINDOW_SECONDS).toBeLessThanOrEqual(70);
    expect(second).toBeGreaterThanOrEqual(130);
    expect(second + WINDOW_SECONDS).toBeLessThanOrEqual(140);
  });

  it("spreads the windows over a track that is loud all through", () => {
    const windows = chooseWindows(track([300, ...LOUD]), 4) ?? [];
    expect(windows).toHaveLength(4);
    for (const [index, start] of windows.entries()) {
      // The parts leave out a second at both ends of the track.
      expect(start).toBeGreaterThanOrEqual(index * 75 - 1);
      expect(start + WINDOW_SECONDS).toBeLessThanOrEqual((index + 1) * 75 + 1);
    }
  });

  it("passes over silence and a break that holds only a sub-bass", () => {
    const levels = track(
      [40, ...LOUD],
      [20, -120, -120],
      [20, -30, MIN_MIDRANGE_DB - 10],
      [40, ...LOUD],
    );
    const windows = chooseWindows(levels, 2) ?? [];
    expect(windows).toHaveLength(2);
    for (const start of windows) {
      expect(start + WINDOW_SECONDS <= 40 + REACH || start >= 80 - REACH).toBe(true);
    }
  });

  it("finds room elsewhere when a whole part of the track is silent", () => {
    const windows = chooseWindows(track([100, ...LOUD], [100, -120, -120]), 4) ?? [];
    expect(windows).toHaveLength(4);
    for (const [index, start] of windows.entries()) {
      expect(start + WINDOW_SECONDS).toBeLessThanOrEqual(100 + REACH);
      if (index > 0) expect(start - (windows[index - 1] ?? 0)).toBeGreaterThan(WINDOW_SECONDS);
    }
  });

  it("keeps away from the very start and end, which encoders move or cut", () => {
    const levels = track([1, ...QUIET], [98, ...LOUD], [1, ...QUIET]);
    const windows = chooseWindows(levels, 1) ?? [];
    expect(windows[0]).toBeGreaterThanOrEqual(1);
    expect((windows[0] ?? 0) + WINDOW_SECONDS).toBeLessThanOrEqual(99);
  });

  it("gives null when there is not enough sound to carry the mark", () => {
    expect(chooseWindows(track([8, ...LOUD]), 4)).toBeNull();
    expect(chooseWindows(track([300, -120, -120]), 4)).toBeNull();
    expect(chooseWindows(track([300, -20, -90]), 4)).toBeNull();
    expect(chooseWindows({ loudness: new Float64Array(), midrange: new Float64Array() }, 4)).toBe(
      null,
    );
  });

  it("gives the same windows every time", () => {
    const levels = track([50, ...LOUD], [9, ...QUIET], [70, ...LOUD]);
    expect(chooseWindows(levels, 4)).toEqual(chooseWindows(levels, 4));
  });
});
