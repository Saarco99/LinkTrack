import { describe, expect, it } from "vitest";
import {
  catalogDownloadState,
  catalogGoesInEmails,
  catalogPageOpen,
  catalogSettingsInputSchema,
  catalogSettingsSchema,
  inCatalogAudience,
  newTrackIds,
} from "./catalog";

const NOW = new Date("2026-12-22T12:00:00Z");
const TRACK_A = "00000000-0000-4000-8000-00000000000a";
const TRACK_B = "00000000-0000-4000-8000-00000000000b";

const open = {
  planIncludes: true,
  contactable: true,
  turnedOff: false,
  endsAt: null,
  trackCount: 2,
  now: NOW,
};

describe("inCatalogAudience", () => {
  const person = { tags: ["Radio", "Warm"], tier: "B" as const };

  it("takes everyone when the artist chose everyone", () => {
    expect(
      inCatalogAudience(person, { audience: "everyone", lists: [], tiers: [] }),
    ).toBe(true);
  });

  it("takes people on a chosen list or with a chosen tier", () => {
    expect(inCatalogAudience(person, { audience: "chosen", lists: ["Radio"], tiers: [] })).toBe(
      true,
    );
    expect(inCatalogAudience(person, { audience: "chosen", lists: [], tiers: ["B"] })).toBe(true);
  });

  it("leaves out people on no chosen list and with no chosen tier", () => {
    expect(
      inCatalogAudience(person, { audience: "chosen", lists: ["Labels"], tiers: ["A"] }),
    ).toBe(false);
    expect(
      inCatalogAudience({ tags: [], tier: null }, { audience: "chosen", lists: [], tiers: [] }),
    ).toBe(false);
  });
});

describe("catalogPageOpen", () => {
  it("is open when everything allows it", () => {
    expect(catalogPageOpen(open)).toEqual({ open: true });
  });

  it.each([
    [{ planIncludes: false }, "no_plan"],
    [{ contactable: false }, "not_contactable"],
    [{ turnedOff: true }, "turned_off"],
    [{ endsAt: NOW }, "ended"],
    [{ endsAt: new Date(NOW.getTime() - 1) }, "ended"],
    [{ trackCount: 0 }, "empty"],
  ] as const)("closes for %o", (change, reason) => {
    expect(catalogPageOpen({ ...open, ...change })).toEqual({ open: false, reason });
  });

  it("stays open before the end date", () => {
    expect(catalogPageOpen({ ...open, endsAt: new Date(NOW.getTime() + 1) })).toEqual({
      open: true,
    });
  });
});

describe("catalogGoesInEmails", () => {
  const goes = { ...open, inEmails: true, inAudience: true };

  it("adds the link for someone in the audience when the artist turned it on", () => {
    expect(catalogGoesInEmails(goes)).toBe(true);
  });

  it("never adds it when it is off, out of the audience, or the page is closed", () => {
    expect(catalogGoesInEmails({ ...goes, inEmails: false })).toBe(false);
    expect(catalogGoesInEmails({ ...goes, inAudience: false })).toBe(false);
    expect(catalogGoesInEmails({ ...goes, turnedOff: true })).toBe(false);
    expect(catalogGoesInEmails({ ...goes, planIncludes: false })).toBe(false);
  });
});

describe("catalogDownloadState", () => {
  it.each([
    ["off", { hasFile: true, answered: true }, "off"],
    ["on", { hasFile: true, answered: false }, "ready"],
    ["on", { hasFile: false, answered: true }, "off"],
    ["after_answer", { hasFile: true, answered: false }, "needs_answer"],
    ["after_answer", { hasFile: true, answered: true }, "ready"],
    ["after_answer", { hasFile: false, answered: false }, "off"],
  ] as const)("%s with %o is %s", (mode, input, expected) => {
    expect(catalogDownloadState(mode, input)).toBe(expected);
  });
});

describe("newTrackIds", () => {
  const tracks = [
    { trackId: TRACK_A, addedAt: new Date("2026-12-01T00:00:00Z") },
    { trackId: TRACK_B, addedAt: new Date("2026-12-20T00:00:00Z") },
  ];

  it("marks nothing new on a first visit", () => {
    expect(newTrackIds(tracks, null)).toEqual(new Set());
  });

  it("marks tracks added after the last visit", () => {
    expect(newTrackIds(tracks, new Date("2026-12-10T00:00:00Z"))).toEqual(new Set([TRACK_B]));
    expect(newTrackIds(tracks, new Date("2026-12-20T00:00:00Z"))).toEqual(new Set());
  });
});

describe("catalogSettingsSchema", () => {
  const valid = {
    inEmails: true,
    audience: "chosen",
    lists: ["Radio"],
    tiers: ["A"],
    words: { heading: "More from Nova Lights", section: "", emailLine: "More of my music:" },
    tracks: [
      { trackId: TRACK_A, download: "off" },
      { trackId: TRACK_B, download: "after_answer" },
    ],
  };

  it("accepts settings and drops empty words", () => {
    const parsed = catalogSettingsSchema.parse(valid);
    expect(parsed.words).toEqual({
      heading: "More from Nova Lights",
      emailLine: "More of my music:",
    });
    expect(parsed.tracks).toHaveLength(2);
  });

  it("refuses a track twice", () => {
    expect(
      catalogSettingsSchema.safeParse({
        ...valid,
        tracks: [
          { trackId: TRACK_A, download: "off" },
          { trackId: TRACK_A, download: "on" },
        ],
      }).success,
    ).toBe(false);
  });

  it("refuses markup and words that are too long", () => {
    expect(
      catalogSettingsSchema.safeParse({ ...valid, words: { heading: "<b>Hi</b>" } }).success,
    ).toBe(false);
    expect(
      catalogSettingsSchema.safeParse({ ...valid, words: { heading: "x".repeat(81) } }).success,
    ).toBe(false);
  });

  it("reads the editor's JSON field", () => {
    expect(catalogSettingsInputSchema.safeParse(JSON.stringify(valid)).success).toBe(true);
    expect(catalogSettingsInputSchema.safeParse("{nope").success).toBe(false);
  });
});
