import { describe, expect, it } from "vitest";
import { followsDevice, timeZoneFromBrowser } from "./artist-time-zone";

describe("timeZoneFromBrowser", () => {
  it("reads the zone among other fields, in the server's spelling", () => {
    expect(timeZoneFromBrowser({ name: "Nova", timeZone: "Asia/Tokyo" })).toBe("Asia/Tokyo");
    expect(timeZoneFromBrowser({ timeZone: "US/Eastern" })).toBe("America/New_York");
    expect(timeZoneFromBrowser({ timeZone: "UTC" })).toBe("UTC");
    expect(timeZoneFromBrowser({ timeZone: "Etc/UTC" })).toBe("UTC");
  });

  it.each([
    undefined,
    null,
    "Asia/Tokyo",
    {},
    { timeZone: 9 },
    { timeZone: "Nowhere/City" },
    { timeZone: "EST" },
    { timeZone: "+02:00" },
    { timeZone: "Europe/Berlin; drop" },
    { timeZone: "x".repeat(200) },
  ])("knows no zone from %j", (sent) => {
    expect(timeZoneFromBrowser(sent)).toBeUndefined();
  });
});

describe("followsDevice", () => {
  // 22 December in UTC and New York, 23 December in Tokyo.
  const now = new Date("2026-12-22T18:00:00Z");
  const setAhead = (releaseDate: string) => ({
    status: "scheduled" as const,
    releaseDaySetAt: new Date("2026-12-01T12:00:00Z"),
    releasedAt: null,
    releaseDate,
  });
  const follows = (current: string, device: string, days: string[] = []) =>
    followsDevice({ current, device, waiting: days.map(setAhead), now });

  it("takes the first zone it hears, and a new one after a move", () => {
    expect(follows("UTC", "America/New_York")).toBe(true);
    expect(follows("Europe/Berlin", "America/New_York")).toBe(true);
  });

  it("changes nothing for the same zone, or a browser that hides it", () => {
    expect(follows("Europe/Berlin", "Europe/Berlin")).toBe(false);
    expect(follows("Europe/Berlin", "UTC")).toBe(false);
  });

  it("keeps a known zone while a release day waits, so a tour moves no release", () => {
    expect(follows("Europe/Berlin", "America/New_York", ["2027-01-15"])).toBe(false);
  });

  it("never puts a track out with the first zone", () => {
    expect(follows("UTC", "Asia/Tokyo", ["2026-12-23"])).toBe(false);
    expect(follows("UTC", "Asia/Tokyo", ["2026-12-24"])).toBe(true);
    expect(follows("UTC", "America/New_York", ["2026-12-23"])).toBe(true);
    // Out already by the clock in use, whatever the device says.
    expect(follows("UTC", "Asia/Tokyo", ["2026-12-22"])).toBe(true);
  });
});
