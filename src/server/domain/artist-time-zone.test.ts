import { describe, expect, it } from "vitest";
import {
  answerCovers,
  suggestedTimeZone,
  timeZoneChoices,
  timeZoneFromSignUp,
  timeZoneInputSchema,
  timeZoneLabel,
  tracksPutOutByZone,
} from "./artist-time-zone";

describe("timeZoneInputSchema", () => {
  it("accepts real zones and stores the server's spelling", () => {
    expect(timeZoneInputSchema.parse({ timeZone: "Europe/Berlin" }).timeZone).toBe("Europe/Berlin");
    expect(timeZoneInputSchema.parse({ timeZone: "US/Eastern" }).timeZone).toBe("America/New_York");
    expect(timeZoneInputSchema.parse({ timeZone: "UTC" }).timeZone).toBe("UTC");
  });

  it.each(["Mars/Olympus", "EST", "+02:00", "Europe/Berlin; drop", "x".repeat(200)])(
    "refuses %s",
    (timeZone) => {
      const parsed = timeZoneInputSchema.safeParse({ timeZone });
      expect(parsed.error?.issues[0]?.message).toBe("invalidChoice");
    },
  );

  it("asks for a zone when there is none", () => {
    expect(timeZoneInputSchema.safeParse({}).error?.issues[0]?.message).toBe("required");
  });
});

describe("timeZoneFromSignUp", () => {
  it("reads the zone among other sign-up fields", () => {
    expect(timeZoneFromSignUp({ name: "Nova", timeZone: "Asia/Tokyo" })).toBe("Asia/Tokyo");
  });

  it.each([undefined, null, "Asia/Tokyo", {}, { timeZone: 9 }, { timeZone: "Nowhere/City" }])(
    "starts without a zone for %j",
    (sent) => {
      expect(timeZoneFromSignUp(sent)).toBeUndefined();
    },
  );
});

describe("suggestedTimeZone", () => {
  it("suggests the device's zone only while none was chosen", () => {
    expect(suggestedTimeZone("UTC", "America/New_York")).toBe("America/New_York");
    expect(suggestedTimeZone("Europe/Berlin", "America/New_York")).toBeNull();
  });

  it("has nothing to suggest for a device on UTC or without a zone", () => {
    expect(suggestedTimeZone("UTC", "UTC")).toBeNull();
    expect(suggestedTimeZone("UTC", null)).toBeNull();
    expect(suggestedTimeZone("UTC", "Nowhere/City")).toBeNull();
  });
});

describe("tracksPutOutByZone", () => {
  // 22 December in UTC and New York, 23 December in Tokyo.
  const now = new Date("2026-12-22T18:00:00Z");
  const scheduled = (trackId: string, releaseDate: string) => ({
    trackId,
    status: "scheduled" as const,
    releaseDaySetAt: new Date("2026-12-01T12:00:00Z"),
    releasedAt: null,
    releaseDate,
  });
  const ids = (tracks: { trackId: string }[]) => tracks.map((track) => track.trackId);

  it("finds the tracks whose day has begun in the new zone only", () => {
    const tracks = [scheduled("tomorrow", "2026-12-23"), scheduled("later", "2026-12-24")];
    const put = (current: string, next: string) =>
      ids(tracksPutOutByZone(tracks, { current, next }, now));
    expect(put("UTC", "Asia/Tokyo")).toEqual(["tomorrow"]);
    expect(put("UTC", "America/New_York")).toEqual([]);
    expect(put("Asia/Tokyo", "UTC")).toEqual([]);
  });

  it("leaves out a track that comes out anyway, and one without release day", () => {
    const tracks = [
      scheduled("today", "2026-12-22"),
      { ...scheduled("details only", "2026-12-23"), releaseDaySetAt: null },
      { ...scheduled("out", "2026-12-23"), status: "released" as const, releasedAt: now },
    ];
    expect(tracksPutOutByZone(tracks, { current: "UTC", next: "Asia/Tokyo" }, now)).toEqual([]);
  });
});

describe("answerCovers", () => {
  const tracks = [{ trackId: "a" }, { trackId: "b" }];

  it("needs no answer when no track comes out", () => {
    expect(answerCovers(null, "Asia/Tokyo", [])).toBe(true);
  });

  it("takes only an answer about this zone and every one of these tracks", () => {
    const yes = (timeZone: string, trackIds: string[]) =>
      answerCovers({ timeZone, trackIds }, "Asia/Tokyo", tracks);
    expect(answerCovers(null, "Asia/Tokyo", tracks)).toBe(false);
    expect(yes("Asia/Tokyo", ["a", "b"])).toBe(true);
    expect(yes("Pacific/Auckland", ["a", "b"])).toBe(false);
    expect(yes("Asia/Tokyo", ["a"])).toBe(false);
  });
});

describe("timeZoneChoices", () => {
  const zones = ["Europe/Berlin", "America/New_York", "America/Argentina/Salta"];

  it("groups cities by area, sorted by the name people look for", () => {
    expect(timeZoneChoices(zones, "UTC")).toEqual({
      plain: [{ value: "UTC", label: "UTC" }],
      areas: [
        {
          label: "America",
          options: [
            { value: "America/New_York", label: "New York" },
            { value: "America/Argentina/Salta", label: "Salta, Argentina" },
          ],
        },
        { label: "Europe", options: [{ value: "Europe/Berlin", label: "Berlin" }] },
      ],
    });
  });

  it("keeps a stored zone the server does not list", () => {
    expect(timeZoneChoices(zones, "Etc/GMT+5").plain).toContainEqual({
      value: "Etc/GMT+5",
      label: "Etc/GMT+5",
    });
    expect(timeZoneChoices(zones, "Europe/Berlin").plain).toHaveLength(1);
  });
});

describe("timeZoneLabel", () => {
  it("writes a zone without underscores", () => {
    expect(timeZoneLabel("America/New_York")).toBe("America/New York");
  });

  it("uses today's names of cities, and keeps what is stored", () => {
    const old = ["Europe/Kiev", "Asia/Calcutta", "Asia/Saigon", "Asia/Katmandu", "Asia/Rangoon"];
    expect(old.map(timeZoneLabel)).toEqual([
      "Europe/Kyiv",
      "Asia/Kolkata",
      "Asia/Ho Chi Minh",
      "Asia/Kathmandu",
      "Asia/Yangon",
    ]);
    expect(timeZoneChoices(old, "UTC").areas).toEqual([
      {
        label: "Asia",
        options: [
          { value: "Asia/Saigon", label: "Ho Chi Minh" },
          { value: "Asia/Katmandu", label: "Kathmandu" },
          { value: "Asia/Calcutta", label: "Kolkata" },
          { value: "Asia/Rangoon", label: "Yangon" },
        ],
      },
      { label: "Europe", options: [{ value: "Europe/Kiev", label: "Kyiv" }] },
    ]);
  });
});
