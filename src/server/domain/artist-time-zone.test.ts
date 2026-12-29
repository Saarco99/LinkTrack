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
  const follows = (current: string, device: string, releaseWaits = false) =>
    followsDevice({ current, device, releaseWaits });

  it("takes the first zone it hears, and a new one after a move", () => {
    expect(follows("UTC", "America/New_York")).toBe(true);
    expect(follows("Europe/Berlin", "America/New_York")).toBe(true);
  });

  it("changes nothing for the same zone, or a browser that hides it", () => {
    expect(follows("Europe/Berlin", "Europe/Berlin")).toBe(false);
    expect(follows("Europe/Berlin", "UTC")).toBe(false);
  });

  it("moves no release day that waits, not even with the first zone", () => {
    expect(follows("Europe/Berlin", "America/New_York", true)).toBe(false);
    expect(follows("UTC", "Asia/Tokyo", true)).toBe(false);
  });
});
