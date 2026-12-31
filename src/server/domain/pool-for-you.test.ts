import { describe, expect, it } from "vitest";
import {
  apart,
  FEED_STEPS,
  feedTotals,
  FIRST_USUAL,
  fitOf,
  orderForYou,
  stepValue,
  type FeedCandidate,
  type OwnStep,
} from "./pool-for-you";

const DAY = 24 * 60 * 60 * 1000;
let artists = 0;
/** By default it is known well enough to need no kept place, and as good as is usual. */
const track = (entryId: string, change: Partial<FeedCandidate> = {}): FeedCandidate => ({
  entryId,
  workspaceId: `artist-${(artists += 1)}`,
  genres: ["techno"],
  msLeft: 7 * DAY,
  shown: 20,
  surplus: 0,
  ...change,
});
const order = (
  tracks: readonly FeedCandidate[],
  change: Partial<Parameters<typeof orderForYou>[0]> = {},
) =>
  orderForYou({
    tracks,
    picked: ["techno"],
    usual: FIRST_USUAL,
    own: [],
    known: new Map(),
    seed: "mara 2026-12-31",
    ...change,
  });
const times = (count: number, own: OwnStep): OwnStep[] => Array.from({ length: count }, () => own);

describe("the steps", () => {
  it("go from nothing for a swipe to 1 for a press, in equal parts", () => {
    expect(FEED_STEPS.map(stepValue)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });

  it("cost a track little when somebody swipes who does not like its genre", () => {
    const swipedBy = (fit: "main" | "other") =>
      feedTotals([{ entryId: "a", fit, listeners: 1, values: 0 }]).tracks.get("a")!.surplus;
    expect(swipedBy("main")).toBeCloseTo(-0.45, 1);
    expect(swipedBy("other")).toBeCloseTo(-0.15, 1);
  });

  it("are compared with what people here really do, once many did something", () => {
    // Everybody leaves early, and one track holds them for the whole short.
    const left = Array.from({ length: 20 }, (_, index) => ({
      entryId: `left${index}`,
      fit: "main" as const,
      listeners: 20,
      values: 20 * 0.1,
    }));
    const stayed = { entryId: "stayed", fit: "main" as const, listeners: 20, values: 20 * 0.4 };
    const { usual, tracks } = feedTotals([...left, stayed]);
    expect(usual.main).toBeGreaterThan(0.1);
    expect(usual.main).toBeLessThan(0.2);
    expect(usual.partly).toBe(FIRST_USUAL.partly);
    expect(tracks.get("stayed")).toEqual({ shown: 20, surplus: expect.closeTo(5, 0) });
    expect(order([track("unheard"), track("stayed", tracks.get("stayed"))], { usual })[0]).toBe(
      "stayed",
    );
  });

  it("add up over the listeners of every fit", () => {
    const { usual, tracks } = feedTotals([
      { entryId: "a", fit: "main", listeners: 2, values: 1.4 },
      { entryId: "a", fit: "other", listeners: 1, values: 0.2 },
    ]);
    expect(tracks.get("a")?.shown).toBe(3);
    expect(tracks.get("a")?.surplus).toBeCloseTo(1.6 - 2 * usual.main - usual.other);
  });

  it("measure a track by the genres somebody picked, the main one first", () => {
    expect(fitOf(["techno"], ["techno", "house"])).toBe("main");
    expect(fitOf(["house"], ["techno", "house"])).toBe("partly");
    expect(fitOf(["trance"], ["techno", "house"])).toBe("other");
    expect(fitOf([], ["techno"])).toBe("partly");
  });
});

describe("the order", () => {
  it("is the same for the same day, and a little different on another", () => {
    const tracks = Array.from({ length: 30 }, (_, index) => track(`t${index}`));
    expect(order([...tracks].reverse())).toEqual(order(tracks));
    expect(order(tracks, { seed: "mara 2027-01-01" })).not.toEqual(order(tracks));
    expect([...order(tracks)].sort()).toEqual(tracks.map((one) => one.entryId).sort());
  });

  it("starts with the genres somebody picked", () => {
    const tracks = [
      track("other", { genres: ["trance"] }),
      track("partly", { genres: ["house", "techno"] }),
      track("main"),
    ];
    expect(order(tracks)).toEqual(["main", "partly", "other"]);
  });

  it("learns from what somebody stays with, more than from what they picked", () => {
    const tracks = [track("picked"), track("stayed", { genres: ["trance"] })];
    const own = [
      ...times(10, { mainGenre: "trance", step: "wentOn" }),
      ...times(10, { mainGenre: "techno", step: "swiped" }),
    ];
    expect(order(tracks)).toEqual(["picked", "stayed"]);
    expect(order(tracks, { own })).toEqual(["stayed", "picked"]);
  });

  it("puts a track that people stay with first, but not for one like", () => {
    const loved = track("loved", { shown: 40, surplus: 40 * 0.4 });
    const oneLike = track("oneLike", { shown: 1, surplus: 1 - FIRST_USUAL.main });
    expect(order([oneLike, loved])).toEqual(["loved", "oneLike"]);
  });

  it("keeps the 5th of 10 places for a track that still needs listeners, the most urgent first", () => {
    const known = Array.from({ length: 16 }, (_, index) => track(`known${index}`));
    // Another genre, so nothing but the kept place brings them up here.
    const fresh = { genres: ["trance" as const], surplus: 0 };
    const tracks = [
      ...known,
      track("hasTime", { ...fresh, shown: 0, msLeft: 14 * DAY }),
      track("almostOver", { ...fresh, shown: 4, msLeft: DAY / 4 }),
      track("leavesSoon", { ...fresh, shown: 0, msLeft: DAY }),
    ];
    const places = order(tracks);
    expect([places[4], places[14]]).toEqual(["leavesSoon", "almostOver"]);
    expect(places.at(-1)).toBe("hasTime");
  });

  it("keeps one artist's tracks apart while there is another choice", () => {
    const mine = { workspaceId: "same", surplus: 10 };
    const tracks = [track("a", mine), track("b", mine), track("c", mine), track("d"), track("e")];
    const places = order(tracks).map((entryId) => "abc".includes(entryId));
    expect(places).toEqual([true, false, true, false, true]);
    expect(order(tracks.slice(0, 3))).toHaveLength(3);
  });

  it("keeps them apart in the whole feed as well, and drops none", () => {
    const by = (workspaceIds: string) => [...workspaceIds].map((workspaceId) => ({ workspaceId }));
    const names = (order: string) =>
      apart(by(order))
        .map((one) => one.workspaceId)
        .join("");
    expect(names("aabc")).toBe("abac");
    expect(names("abba")).toBe("abab");
    expect(names("baaa")).toBe("baaa");
    expect(names("")).toBe("");
  });

  it("ends with what was on the screen already, the longest ago first", () => {
    const tracks = ["new", "today", "swiped", "liked"].map((entryId) => track(entryId));
    const known = new Map([
      ["today", { daysAgo: 0, step: "pressed" as const }],
      ["swiped", { daysAgo: 3, step: "swiped" as const }],
      ["liked", { daysAgo: 3, step: "pressed" as const }],
    ]);
    expect(order(tracks, { known })).toEqual(["new", "liked", "swiped", "today"]);
  });

  it("has an answer for a listener without genres or history, and for an empty pool", () => {
    expect(order([track("a"), track("b", { genres: [] })], { picked: [] })).toHaveLength(2);
    expect(order([])).toEqual([]);
  });
});
