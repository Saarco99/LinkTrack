import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOME_SQUARES,
  HOME_SQUARE_KEYS,
  homePeriodInputSchema,
  homePeriodRange,
  homeSquaresSchema,
  isNowSquare,
  resolveHomePeriod,
  resolveHomeSquares,
  withHomeSquare,
} from "./home-squares";

const now = new Date("2026-12-24T09:30:00.000Z");
const nothingStored = { homePeriod: null, homeSince: null, homeFrom: null, homeTo: null };

describe("which squares show", () => {
  it("starts with the defaults", () => {
    expect(resolveHomeSquares(null)).toEqual(["sent", "played", "replied", "awaiting"]);
  });

  it("keeps a stored choice in its order", () => {
    const choice = ["contacts", "downloaded", "opened", "tracks"];
    expect(resolveHomeSquares(choice)).toEqual(choice);
  });

  it("always shows four different squares, whatever was stored", () => {
    expect(resolveHomeSquares(["retired", "played", "played"])).toEqual([
      "played",
      "sent",
      "replied",
      "awaiting",
    ]);
    expect(resolveHomeSquares([...HOME_SQUARE_KEYS])).toHaveLength(4);
  });

  it("accepts exactly four different known squares", () => {
    expect(homeSquaresSchema.safeParse(DEFAULT_HOME_SQUARES).success).toBe(true);
    expect(homeSquaresSchema.safeParse(["sent", "played", "replied"]).success).toBe(false);
    expect(homeSquaresSchema.safeParse(["sent", "sent", "played", "replied"]).success).toBe(false);
    expect(homeSquaresSchema.safeParse(["sent", "x", "played", "replied"]).success).toBe(false);
  });

  it("swaps two squares when one is picked that already shows", () => {
    const squares = ["sent", "played", "replied", "awaiting"] as const;
    expect(withHomeSquare(squares, 0, "tracks")).toEqual([
      "tracks",
      "played",
      "replied",
      "awaiting",
    ]);
    expect(withHomeSquare(squares, 0, "awaiting")).toEqual([
      "awaiting",
      "played",
      "replied",
      "sent",
    ]);
  });

  it("knows which squares are about right now", () => {
    expect(HOME_SQUARE_KEYS.filter(isNowSquare)).toEqual(["tracks", "contacts", "awaiting"]);
  });
});

describe("the stored dates", () => {
  it("counts all time when nothing was chosen or the choice cannot be read", () => {
    expect(resolveHomePeriod(nothingStored)).toEqual({ kind: "all" });
    expect(resolveHomePeriod({ ...nothingStored, homePeriod: "retired" })).toEqual({ kind: "all" });
    expect(resolveHomePeriod({ ...nothingStored, homePeriod: "since" })).toEqual({ kind: "all" });
    expect(resolveHomePeriod({ ...nothingStored, homePeriod: "custom" })).toEqual({ kind: "all" });
  });

  it("reads each kind", () => {
    expect(resolveHomePeriod({ ...nothingStored, homePeriod: "30d" })).toEqual({ kind: "30d" });
    expect(resolveHomePeriod({ ...nothingStored, homePeriod: "since", homeSince: now })).toEqual({
      kind: "since",
      since: now,
    });
    expect(
      resolveHomePeriod({ ...nothingStored, homePeriod: "custom", homeFrom: "2026-12-01" }),
    ).toEqual({ kind: "custom", from: "2026-12-01", to: null });
  });
});

describe("what a period covers", () => {
  const range = (...args: Parameters<typeof homePeriodRange>) => {
    const { from, before } = homePeriodRange(...args);
    return [from?.toISOString() ?? null, before?.toISOString() ?? null];
  };

  it("has no ends for all time", () => {
    expect(range({ kind: "all" }, now, "UTC")).toEqual([null, null]);
  });

  it("goes back 7 and 30 whole days, like the Sent squares", () => {
    expect(range({ kind: "7d" }, now, "UTC")).toEqual(["2026-12-17T09:30:00.000Z", null]);
    expect(range({ kind: "30d" }, now, "UTC")).toEqual(["2026-11-24T09:30:00.000Z", null]);
  });

  it("starts from zero at the moment it was pressed", () => {
    expect(range({ kind: "since", since: now }, now, "UTC")).toEqual([now.toISOString(), null]);
  });

  it("starts the year at midnight where the artist is", () => {
    expect(range({ kind: "year" }, now, "Asia/Jerusalem")).toEqual([
      "2025-12-31T22:00:00.000Z",
      null,
    ]);
    // Already 2027 in Auckland while it is still 2026 in UTC.
    expect(range({ kind: "year" }, new Date("2026-12-31T12:00:00Z"), "Pacific/Auckland")).toEqual([
      "2026-12-31T11:00:00.000Z",
      null,
    ]);
  });

  it("includes both chosen days, also over a clock change", () => {
    // Berlin leaves summer time on 25 October 2026: that day has 25 hours.
    expect(
      range({ kind: "custom", from: "2026-10-25", to: "2026-10-25" }, now, "Europe/Berlin"),
    ).toEqual(["2026-10-24T22:00:00.000Z", "2026-10-25T23:00:00.000Z"]);
    expect(range({ kind: "custom", from: "2026-12-01", to: null }, now, "UTC")).toEqual([
      "2026-12-01T00:00:00.000Z",
      null,
    ]);
  });

  it("falls back to UTC for a time zone it does not know", () => {
    expect(range({ kind: "year" }, now, "Mars/Base")).toEqual(["2026-01-01T00:00:00.000Z", null]);
  });
});

describe("what the form may send", () => {
  const parse = (input: unknown) => homePeriodInputSchema.safeParse(input);

  it("accepts the presets, a restart and dates in order", () => {
    for (const kind of ["7d", "30d", "year", "all", "since", "restart"]) {
      expect(parse({ kind }).success).toBe(true);
    }
    expect(parse({ kind: "custom", from: "2026-12-01", to: "2026-12-01" }).success).toBe(true);
    expect(parse({ kind: "custom", from: "2026-12-01", to: null }).success).toBe(true);
  });

  it("refuses dates out of order, impossible dates and anything else", () => {
    expect(parse({ kind: "custom", from: "2026-12-02", to: "2026-12-01" }).success).toBe(false);
    expect(parse({ kind: "custom", from: "2026-02-30", to: null }).success).toBe(false);
    expect(parse({ kind: "custom", from: "", to: null }).success).toBe(false);
    expect(parse({ kind: "custom", from: "0001-01-01", to: null }).success).toBe(false);
    expect(parse({ kind: "decade" }).success).toBe(false);
    expect(parse(null).success).toBe(false);
  });
});
