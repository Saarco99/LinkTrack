import { describe, expect, it } from "vitest";
import {
  computeSentTiles,
  DEFAULT_SENT_TILES,
  emailsLeftToday,
  resolveSentTiles,
  SENT_TILE_KEYS,
  sentTilesEditorOrder,
  sentTilesSchema,
  sentTilesToStore,
  type SentTileCounts,
} from "./sent-tiles";

const counts: SentTileCounts = {
  sentMessages: 12,
  sentLast7Days: 2,
  sentLast30Days: 4,
  sentRecipients: 10,
  opened: 8,
  wentToSoundCloud: 3,
  played: 6,
  completed: 3,
  downloaded: 1,
  feedback: 2,
  willPlay: 1,
  replied: 1,
  needsAttention: 2,
  bounced: 1,
  emailsLeftToday: 38,
};

describe("computeSentTiles", () => {
  it("shows outcomes as a share of the people reached and keeps the chosen order", () => {
    expect(computeSentTiles(counts, ["replied", "opened", "sent7"])).toEqual([
      { key: "replied", kind: "share", value: 1, total: 10, percent: 10, filtered: true },
      { key: "opened", kind: "share", value: 8, total: 10, percent: 80, filtered: true },
      { key: "sent7", kind: "count", value: 2, filtered: true },
    ]);
  });

  it("keeps SoundCloud presses apart from plays", () => {
    const [soundcloud, played] = computeSentTiles({ ...counts, played: 0, wentToSoundCloud: 5 }, [
      "wentToSoundCloud",
      "played",
    ]);
    expect(soundcloud).toMatchObject({ value: 5, percent: 50 });
    expect(played).toMatchObject({ value: 0, percent: 0 });
  });

  it("gives every square a value from its own count", () => {
    const tiles = computeSentTiles(counts, SENT_TILE_KEYS);
    expect(Object.fromEntries(tiles.map((tile) => [tile.key, tile.value]))).toEqual({
      sent: 12,
      people: 10,
      sent7: 2,
      sent30: 4,
      opened: 8,
      wentToSoundCloud: 3,
      played: 6,
      completed: 3,
      downloaded: 1,
      feedback: 2,
      willPlay: 1,
      replied: 1,
      needsAttention: 2,
      bounced: 1,
      emailsLeft: 38,
    });
  });

  it("marks the email cap as the only square the filters do not change", () => {
    const unfiltered = computeSentTiles(counts, SENT_TILE_KEYS)
      .filter((tile) => !tile.filtered)
      .map((tile) => tile.key);
    expect(unfiltered).toEqual(["emailsLeft"]);
  });

  it("shows no percentage when nobody was reached", () => {
    const empty = { ...counts, sentRecipients: 0, opened: 0 };
    expect(computeSentTiles(empty, ["opened"])).toEqual([
      { key: "opened", kind: "share", value: 0, total: 0, percent: null, filtered: true },
    ]);
  });
});

describe("resolveSentTiles", () => {
  it("falls back to the defaults when nothing was chosen", () => {
    expect(resolveSentTiles(null)).toEqual(DEFAULT_SENT_TILES);
    expect(resolveSentTiles(undefined)).toEqual(DEFAULT_SENT_TILES);
  });

  it("keeps an empty choice empty", () => {
    expect(resolveSentTiles([])).toEqual([]);
  });

  it("drops unknown and repeated keys and keeps the order", () => {
    expect(resolveSentTiles(["replied", "retired_square", "opened", "replied"])).toEqual([
      "replied",
      "opened",
    ]);
  });
});

describe("sentTilesToStore", () => {
  it("stores nothing for the default choice, so later defaults still apply", () => {
    expect(sentTilesToStore(DEFAULT_SENT_TILES)).toBeNull();
  });

  it("stores a reordered or shorter choice as given", () => {
    const reordered = [...DEFAULT_SENT_TILES].reverse();
    expect(sentTilesToStore(reordered)).toEqual(reordered);
    expect(sentTilesToStore(["downloaded"])).toEqual(["downloaded"]);
    expect(sentTilesToStore([])).toEqual([]);
  });
});

describe("sentTilesSchema", () => {
  it("accepts known keys once each", () => {
    expect(sentTilesSchema.safeParse(["opened", "wentToSoundCloud"]).success).toBe(true);
    expect(sentTilesSchema.safeParse([]).success).toBe(true);
  });

  it("rejects unknown and repeated keys", () => {
    expect(sentTilesSchema.safeParse(["opened", "opened"]).success).toBe(false);
    expect(sentTilesSchema.safeParse(["playedOnSoundCloud"]).success).toBe(false);
  });
});

describe("sentTilesEditorOrder", () => {
  it("lists the chosen squares first, then every other square once", () => {
    const order = sentTilesEditorOrder(["replied", "opened"]);
    expect(order.slice(0, 2)).toEqual([
      { key: "replied", shown: true },
      { key: "opened", shown: true },
    ]);
    expect(order).toHaveLength(SENT_TILE_KEYS.length);
    expect(order.slice(2).every((item) => !item.shown)).toBe(true);
    expect(new Set(order.map((item) => item.key)).size).toBe(SENT_TILE_KEYS.length);
  });
});

describe("emailsLeftToday", () => {
  it("sums each account's remaining cap and never goes below zero", () => {
    expect(
      emailsLeftToday([
        { dailyCap: 50, usedInWindow: 12 },
        { dailyCap: 20, usedInWindow: 26 },
      ]),
    ).toBe(38);
    expect(emailsLeftToday([])).toBe(0);
  });
});
