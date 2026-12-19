import { describe, expect, it } from "vitest";
import {
  buildHeatMap,
  HEAT_MAP_MAX_BINS,
  HEAT_MAP_MIN_LISTENERS,
  type HeardSession,
} from "./heat-map";

const MINUTE = 60_000;

/** Three people who each heard the whole of a 2-minute track once. */
function wholeTrack(people = 3): HeardSession[] {
  return Array.from({ length: people }, (_, index) => ({
    personKey: `p${index}`,
    runs: [[0, 2 * MINUTE, 1]],
  }));
}

function ready(map: ReturnType<typeof buildHeatMap>) {
  if (map.kind !== "ready") throw new Error(`expected a map, got ${map.kind}`);
  return map;
}

describe("buildHeatMap", () => {
  it("needs the track's length", () => {
    expect(buildHeatMap({ durationMs: null, sessions: wholeTrack() })).toEqual({
      kind: "no_length",
    });
  });

  it("waits for enough listeners before drawing anything", () => {
    expect(buildHeatMap({ durationMs: 2 * MINUTE, sessions: wholeTrack(2) })).toEqual({
      kind: "not_enough",
      listeners: 2,
      needed: HEAT_MAP_MIN_LISTENERS,
    });
  });

  it("splits a track into one-second parts, up to a limit", () => {
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions: wholeTrack() }));
    expect(map.bins).toHaveLength(HEAT_MAP_MAX_BINS);
    expect(map.bins[0]).toEqual({ startMs: 0, endMs: 1000, listeners: 3, replayers: 0 });
    expect(map.bins.at(-1)?.endMs).toBe(2 * MINUTE);

    const long = ready(buildHeatMap({ durationMs: 6 * MINUTE, sessions: wholeTrack() }));
    expect(long.bins).toHaveLength(HEAT_MAP_MAX_BINS);
    expect(long.bins[1]).toMatchObject({ startMs: 3000, endMs: 6000 });
  });

  it("counts people, not sessions, and adds up overlapping parts", () => {
    const sessions: HeardSession[] = [
      { personKey: "a", runs: [[0, 30_000, 1]] },
      // The same person comes back for 20–60 s: one listener there, and 20–30 s replayed.
      { personKey: "a", runs: [[20_000, 60_000, 1]] },
      { personKey: "b", runs: [[10_000, 40_000, 1]] },
      { personKey: "c", runs: [[50_000, 2 * MINUTE, 1]] },
    ];
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions }));
    expect(map.listeners).toBe(3);
    const at = (second: number) => map.bins[second];
    expect(at(5)).toMatchObject({ listeners: 1, replayers: 0 });
    expect(at(15)).toMatchObject({ listeners: 2, replayers: 0 });
    expect(at(25)).toMatchObject({ listeners: 2, replayers: 1 });
    expect(at(45)).toMatchObject({ listeners: 1, replayers: 0 });
    expect(at(55)).toMatchObject({ listeners: 2, replayers: 0 });
    expect(at(100)).toMatchObject({ listeners: 1, replayers: 0 });
  });

  it("marks a part replayed within one visit, and names the most replayed stretch", () => {
    const drop: HeardSession["runs"] = [
      [0, 60_000, 1],
      [60_000, 75_000, 2],
      [75_000, 2 * MINUTE, 1],
    ];
    const sessions: HeardSession[] = [
      { personKey: "a", runs: drop },
      { personKey: "b", runs: drop },
      { personKey: "c", runs: [[0, 2 * MINUTE, 1]] },
    ];
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions }));
    expect(map.bins[65]).toMatchObject({ listeners: 3, replayers: 2 });
    expect(map.bins[80]).toMatchObject({ listeners: 3, replayers: 0 });
    expect(map.mostReplayed).toEqual({ startMs: 60_000, endMs: 75_000, replayers: 2 });
    expect(map.maxListeners).toBe(3);
  });

  it("has no most replayed stretch when nobody replayed", () => {
    expect(
      ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions: wholeTrack() })).mostReplayed,
    ).toBeNull();
  });

  it("does not count the edges of runs split between beacons as replays", () => {
    // One continuous listen, sent as two runs that meet inside a part.
    const split: HeardSession[] = ["a", "b", "c"].map((personKey) => ({
      personKey,
      runs: [
        [0, 10_500, 1],
        [10_500, 2 * MINUTE, 1],
      ],
    }));
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions: split }));
    expect(map.bins.every((bin) => bin.replayers === 0 && bin.listeners === 3)).toBe(true);
  });

  it("ignores a moment too short to be a part heard", () => {
    const sessions: HeardSession[] = [
      ...wholeTrack(3),
      // A quarter-second blip: not a listener, and nothing replayed.
      { personKey: "d", runs: [[30_000, 30_250, 1]] },
      { personKey: "a", runs: [[40_000, 40_250, 1]] },
    ];
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions }));
    expect(map.listeners).toBe(3);
    expect(map.bins[30]).toMatchObject({ listeners: 3, replayers: 0 });
    expect(map.bins[40]).toMatchObject({ listeners: 3, replayers: 0 });
  });

  it("does not count a session that only sought (no runs) as a listener", () => {
    const sessions: HeardSession[] = [...wholeTrack(2), { personKey: "seeker", runs: [] }];
    expect(buildHeatMap({ durationMs: 2 * MINUTE, sessions })).toMatchObject({
      kind: "not_enough",
      listeners: 2,
    });
  });

  it("handles very short tracks", () => {
    const tiny = ready(
      buildHeatMap({
        durationMs: 2500,
        sessions: ["a", "b", "c"].map((personKey) => ({ personKey, runs: [[0, 2500, 1]] })),
      }),
    );
    expect(tiny.bins.map((bin) => [bin.startMs, bin.endMs, bin.listeners])).toEqual([
      [0, 1000, 3],
      [1000, 2000, 3],
      [2000, 2500, 3],
    ]);

    const blip = ready(
      buildHeatMap({
        durationMs: 400,
        sessions: ["a", "b", "c"].map((personKey) => ({ personKey, runs: [[0, 400, 1]] })),
      }),
    );
    expect(blip.bins).toEqual([{ startMs: 0, endMs: 400, listeners: 3, replayers: 0 }]);
  });

  it("clips runs to the track's length", () => {
    const sessions: HeardSession[] = ["a", "b", "c"].map((personKey) => ({
      personKey,
      runs: [[110_000, 125_000, 1]],
    }));
    const map = ready(buildHeatMap({ durationMs: 2 * MINUTE, sessions }));
    expect(map.bins.at(-1)).toMatchObject({ listeners: 3 });
    expect(map.bins).toHaveLength(HEAT_MAP_MAX_BINS);
  });
});
