import { describe, expect, it } from "vitest";
import {
  atOriginalSpeed,
  findOffsets,
  OUTLINE_STEPS_PER_DB,
  outlineOf,
  packOutline,
  unpackOutline,
} from "./alignment";
import { LEVELS_PER_SECOND } from "./windows";

/** A made-up loudness curve: a beat, and sections of different loudness. */
function curve(seconds: number, seed: number): number[] {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  let section = -10;
  return Array.from({ length: seconds * LEVELS_PER_SECOND }, (_, index) => {
    if (index % (15 * LEVELS_PER_SECOND) === 0) section = -8 - 18 * random();
    const beat = index % 10 < 2 ? 4 : 0;
    return section + beat + 3 * random();
  });
}
const levelsOf = (db: number[]) => Float64Array.from(db, (value) => 10 ** (value / 10));

const master = curve(200, 7);
const outline = outlineOf(levelsOf(master));

describe("findOffsets", () => {
  it("finds the same file at zero, whatever its volume", () => {
    expect(findOffsets(outline, outline)[0]).toMatchObject({ offset: 0 });
    const turnedDown = outlineOf(levelsOf(master.map((db) => db - 6)));
    const [best] = findOffsets(turnedDown, outline);
    expect(best?.offset).toBe(0);
    expect(best?.likeness).toBeGreaterThan(0.99);
  });

  it("finds how far a copy was moved by a cut or a silent start", () => {
    const cut = outlineOf(levelsOf(master.slice(3 * LEVELS_PER_SECOND + 7)));
    expect(findOffsets(cut, outline)[0]?.offset).toBe(-(3 * LEVELS_PER_SECOND + 7));
    const late = outlineOf(levelsOf([...new Array<number>(50).fill(-100), ...master]));
    expect(findOffsets(late, outline)[0]?.offset).toBe(50);
  });

  it("finds where a clip from the middle belongs", () => {
    const clip = outlineOf(levelsOf(master.slice(1500, 3200)));
    expect(findOffsets(clip, outline)[0]?.offset).toBe(-1500);
  });

  it("says nothing about another track, silence, or a file too short to compare", () => {
    expect(findOffsets(outlineOf(levelsOf(curve(200, 99))), outline)).toEqual([]);
    expect(findOffsets(outlineOf(new Float64Array(4000)), outline)).toEqual([]);
    expect(findOffsets(outline.slice(0, 100), outline)).toEqual([]);
  });
});

describe("atOriginalSpeed", () => {
  it("lays a faster copy over the original again", () => {
    const stretch = 1 / 1.04;
    const faster = outlineOf(
      levelsOf(
        Array.from(
          { length: Math.floor(master.length * stretch) },
          (_, index) => master[Math.round(index / stretch)] ?? -100,
        ),
      ),
    );
    expect(findOffsets(faster, outline)[0]?.likeness ?? 0).toBeLessThan(0.9);
    const [best] = findOffsets(atOriginalSpeed(faster, stretch), outline);
    expect(Math.abs(best?.offset ?? 99)).toBeLessThanOrEqual(1);
    expect(best?.likeness).toBeGreaterThan(0.9);
  });
});

describe("the stored outline", () => {
  it("comes back as it was, one byte a slice", () => {
    expect(unpackOutline(packOutline(outline))).toEqual(outline);
    expect(Buffer.from(packOutline(outline), "base64")).toHaveLength(outline.length);
  });

  it("keeps loudness to a part of a decibel and stops at silence", () => {
    const [loud = 0, quieter = 0, silent = 1] = outlineOf(levelsOf([-10, -20, -200]));
    expect((loud - quieter) / OUTLINE_STEPS_PER_DB).toBeCloseTo(10, 0);
    expect(silent).toBe(0);
  });
});
