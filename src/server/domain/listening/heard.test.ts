import { describe, expect, it } from "vitest";
import {
  encodeHeardRuns,
  HEARD_SLOT_MS,
  heardCell,
  heardPercent,
  heardWeightMs,
  MAX_HEARD_RUNS,
  planHeard,
  type HeardContext,
  type HeardRun,
} from "./heard";

function context(overrides: Partial<HeardContext> = {}): HeardContext {
  return {
    played: true,
    reportedListenedMs: 60_000,
    wallClockMs: 600_000,
    trackDurationMs: 200_000,
    storedWeightMs: 0,
    ...overrides,
  };
}

describe("heardPercent", () => {
  it("is the share of the track that played, each part once", () => {
    expect(heardPercent([[0, 40_000, 1]], 300_000)).toBe(13);
    expect(heardPercent([[0, 40_000, 2]], 300_000)).toBe(13);
    expect(
      heardPercent(
        [
          [0, 15_000, 1],
          [285_000, 300_000, 1],
        ],
        300_000,
      ),
    ).toBe(10);
  });

  it("never reads as nothing after a play, nor as the end", () => {
    expect(heardPercent([[0, 6000, 1]], 3_600_000)).toBe(1);
    expect(heardPercent([[0, 300_000, 1]], 300_000)).toBe(99);
    expect(heardPercent([[0, 305_000, 1]], 300_000)).toBe(99);
  });

  it("never claims more than a file that is longer than its known length gives", () => {
    // Heard up to 3:00 of a track said to be 1:40: at least 3 minutes long.
    expect(
      heardPercent(
        [
          [0, 10_000, 1],
          [150_000, 180_000, 1],
        ],
        100_000,
      ),
    ).toBe(22);
  });

  it("is 0 when nothing played or the length is unknown", () => {
    expect(heardPercent(null, 300_000)).toBe(0);
    expect(heardPercent([], 300_000)).toBe(0);
    expect(heardPercent([[0, 6000, 1]], null)).toBe(0);
    expect(heardPercent([[0, 6000, 1]], 0)).toBe(0);
  });
});

describe("heardCell", () => {
  it("leaves the cell empty for a play whose share nobody knows", () => {
    expect(heardCell(1, 0)).toBe("");
    expect(heardCell(1, 7)).toBe("7");
    expect(heardCell(0, 0)).toBe("0");
  });
});

describe("encodeHeardRuns", () => {
  it("joins slots heard the same number of times into runs", () => {
    // 0–1 s heard once, 1–1.5 s twice, a gap, then 2–2.5 s once.
    const passes = [1, 1, 1, 1, 2, 2, 0, 0, 1, 1];
    expect(encodeHeardRuns(passes, 2400)).toEqual([
      [0, 1000, 1],
      [1000, 1500, 2],
      [2000, 2400, 1],
    ]);
  });

  it("counts three or more passes as heard again", () => {
    expect(encodeHeardRuns([5, 2], 500)).toEqual([[0, 500, 2]]);
  });

  it("gives nothing when nothing played", () => {
    expect(encodeHeardRuns(new Uint8Array(40), 10_000)).toEqual([]);
  });

  it("keeps the longest runs when there are too many, in order", () => {
    // 40 one-slot runs, then one long run.
    const passes = [...Array.from({ length: 40 }, () => [1, 0]).flat(), 1, 1, 1, 1];
    const runs = encodeHeardRuns(passes, passes.length * HEARD_SLOT_MS);
    expect(runs).toHaveLength(MAX_HEARD_RUNS);
    expect(runs.at(-1)).toEqual([80 * HEARD_SLOT_MS, 84 * HEARD_SLOT_MS, 1]);
    const starts = runs.map(([start]) => start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe("heardWeightMs", () => {
  it("counts each pass", () => {
    expect(
      heardWeightMs([
        [0, 10_000, 1],
        [10_000, 15_000, 2],
      ]),
    ).toBe(20_000);
  });
});

describe("planHeard", () => {
  const runs: HeardRun[] = [
    [0, 30_000, 1],
    [30_000, 45_000, 2],
  ];

  it("stores a map that fits the accepted listened time", () => {
    expect(planHeard(runs, context({ reportedListenedMs: 60_000 }))).toEqual(runs);
  });

  it("stores nothing for a seek without a play", () => {
    expect(planHeard(runs, context({ played: false }))).toBeNull();
  });

  it("stores nothing when there is no map", () => {
    expect(planHeard(undefined, context())).toBeNull();
    expect(planHeard([], context())).toBeNull();
  });

  it("refuses a map that claims more than was listened", () => {
    // 60 s claimed, 20 s accepted (a forged map, or a seek dressed up as play).
    expect(planHeard(runs, context({ reportedListenedMs: 20_000 }))).toBeNull();
    // Slot rounding at the run edges is allowed.
    expect(planHeard(runs, context({ reportedListenedMs: 59_000 }))).toEqual(runs);
  });

  it("keeps a full second listen, which is longer than the track", () => {
    const twice: HeardRun[] = [[0, 200_000, 2]];
    expect(planHeard(twice, context({ reportedListenedMs: 400_000 }))).toEqual(twice);
  });

  it("refuses listened time that has not passed yet", () => {
    expect(planHeard(runs, context({ wallClockMs: 50_000 }))).toBeNull();
  });

  it("refuses runs out of order, overlapping, empty or with odd passes", () => {
    expect(
      planHeard(
        [
          [10_000, 20_000, 1],
          [0, 5000, 1],
        ],
        context(),
      ),
    ).toBeNull();
    expect(
      planHeard(
        [
          [0, 20_000, 1],
          [10_000, 30_000, 1],
        ],
        context(),
      ),
    ).toBeNull();
    expect(planHeard([[5000, 5000, 1]], context())).toBeNull();
    expect(planHeard([[0, 5000, 3]], context())).toBeNull();
    expect(planHeard([[0, 5000, 0]], context())).toBeNull();
  });

  it("refuses runs past the end of the track, with a little slack", () => {
    expect(planHeard([[190_000, 205_000, 1]], context())).toBeNull();
    expect(planHeard([[190_000, 203_000, 1]], context())).toEqual([[190_000, 203_000, 1]]);
    // A track without a stored length is checked against listened time only.
    expect(planHeard([[190_000, 205_000, 1]], context({ trackDurationMs: null }))).toEqual([
      [190_000, 205_000, 1],
    ]);
  });

  it("keeps the stored map when an older beacon arrives late", () => {
    expect(planHeard([[0, 10_000, 1]], context({ storedWeightMs: 30_000 }))).toBeNull();
    expect(planHeard([[0, 30_000, 1]], context({ storedWeightMs: 30_000 }))).toEqual([
      [0, 30_000, 1],
    ]);
  });
});
