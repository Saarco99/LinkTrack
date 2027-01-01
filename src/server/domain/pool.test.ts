import { describe, expect, it } from "vitest";
import {
  STATEMENT_VERSION,
  clipStartSchema,
  closestGenre,
  poolTracksAllowed,
  putInPoolSchema,
  timeLeft,
} from "./pool";

describe("closestGenre", () => {
  it.each([
    ["Techno", "techno"],
    ["melodic techno", "melodic_techno"],
    ["Melodic House & Techno", "melodic_techno"],
    ["Deep House / Techno", "deep_house"],
    ["DnB", "drum_and_bass"],
    ["Drum & Bass", "drum_and_bass"],
    ["R&B", "rnb"],
    ["Hip-Hop", "hip_hop"],
    ["UK Garage", "garage"],
    ["psy-trance", "psytrance"],
    ["Minimal House", "minimal_house"],
    ["Minimal / Deep Tech", "minimal_house"],
    ["Microhouse", "minimal_house"],
    ["Minimal", "minimal"],
    ["Minimal Techno", "minimal"],
  ])("%s is %s", (typed, genre) => expect(closestGenre(typed)).toBe(genre));

  it.each([null, "", "Klezmer", "housewarming", "technology"])("%s is none of them", (typed) =>
    expect(closestGenre(typed)).toBeNull(),
  );
});

describe("putInPoolSchema", () => {
  const sent = {
    mainGenre: "house",
    secondGenre: "",
    thirdGenre: "",
    days: "14",
    downloads: "ask",
    downloadFile: "mp3",
    rights: String(STATEMENT_VERSION),
  };

  it("keeps the main genre first, and each one once", () => {
    expect(putInPoolSchema.parse({ ...sent, secondGenre: "techno", thirdGenre: "house" })).toEqual({
      genres: ["house", "techno"],
      days: 14,
      takesMessages: false,
      downloads: "ask",
      downloadFile: "mp3",
    });
  });

  it("takes the start of the short in full seconds, or none", () => {
    expect(putInPoolSchema.parse({ ...sent, clipStart: "83" }).clipStart).toBe(83);
    expect(putInPoolSchema.parse({ ...sent, clipStart: "" }).clipStart).toBeUndefined();
    expect(clipStartSchema.parse({ clipStart: "0" })).toEqual({ clipStart: 0 });
  });
  it("takes messages when the box is ticked", () =>
    expect(putInPoolSchema.parse({ ...sent, messages: "yes" }).takesMessages).toBe(true));

  it.each([
    ["no main genre", { mainGenre: "" }],
    ["a genre that is not on the list", { secondGenre: "klezmer" }],
    ["another time", { days: "365" }],
    ["no word about downloads", { downloads: undefined }],
    ["a file there is not", { downloadFile: "stems" }],
    ["a statement nobody made", { rights: undefined }],
    ["the statement of a page from before the rule about AI", { rights: "yes" }],
    ["a start before the beginning", { clipStart: "-1" }],
    ["half a second", { clipStart: "1.5" }],
    ["no number", { clipStart: "soon" }],
  ])("refuses %s", (_case, change) =>
    expect(putInPoolSchema.safeParse({ ...sent, ...change }).success).toBe(false),
  );
});

it("gives every plan its number of tracks", () => {
  expect(["basic", "pro", "max"].map((plan) => poolTracksAllowed(plan as "basic"))).toEqual([
    1, 3, 10,
  ]);
});

it.each([
  [14 * 24 * 3_600_000 - 1, { unit: "days", count: 13 }],
  [48 * 3_600_000, { unit: "days", count: 2 }],
  [48 * 3_600_000 - 1, { unit: "hours", count: 47 }],
  [3_600_000, { unit: "hours", count: 1 }],
  [3_599_999, { unit: "soon", count: 0 }],
])("%i ms left reads as %o", (ms, expected) => expect(timeLeft(ms)).toEqual(expected));
