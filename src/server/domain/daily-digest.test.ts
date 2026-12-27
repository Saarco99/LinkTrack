import { describe, expect, it } from "vitest";
import {
  dailyDigestPreferenceSchema,
  decideDailyDigestChange,
  dueDigestDay,
  type DigestDay,
} from "./daily-digest";

const HOUR = 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);
const hoursIn = (day: DigestDay | null) =>
  day ? (day.end.getTime() - day.start.getTime()) / HOUR : null;

describe("dueDigestDay", () => {
  it("covers the previous day in the owner's zone from 9:00 on", () => {
    expect(dueDigestDay(at("2026-12-16T08:59:59Z"), "UTC")).toBeNull();
    expect(dueDigestDay(at("2026-12-16T09:00:00Z"), "UTC")).toEqual({
      date: "2026-12-15",
      start: at("2026-12-15T00:00:00Z"),
      end: at("2026-12-16T00:00:00Z"),
    });
    expect(dueDigestDay(at("2026-12-16T13:00:00Z"), "America/New_York")).toBeNull();
    expect(dueDigestDay(at("2026-12-16T14:00:00Z"), "America/New_York")).toEqual({
      date: "2026-12-15",
      start: at("2026-12-15T05:00:00Z"),
      end: at("2026-12-16T05:00:00Z"),
    });
  });

  it("follows the local date where 9:00 is on another UTC date", () => {
    // 9:00 on the 17th in Kiritimati (UTC+14) is still the 16th in UTC.
    expect(dueDigestDay(at("2026-12-16T18:00:00Z"), "Pacific/Kiritimati")).toBeNull();
    expect(dueDigestDay(at("2026-12-16T19:00:00Z"), "Pacific/Kiritimati")).toEqual({
      date: "2026-12-16",
      start: at("2026-12-15T10:00:00Z"),
      end: at("2026-12-16T10:00:00Z"),
    });
  });

  it.each([
    ["Asia/Kolkata", "2026-12-16T03:00:00Z", "2026-12-16T04:00:00Z", "2026-12-14T18:30:00Z"],
    ["Asia/Kathmandu", "2026-12-16T03:00:00Z", "2026-12-16T04:00:00Z", "2026-12-14T18:15:00Z"],
  ])("goes at the first full hour after 9:00 in %s", (zone, before, first, start) => {
    expect(dueDigestDay(at(before), zone)).toBeNull();
    expect(dueDigestDay(at(first), zone)).toMatchObject({ date: "2026-12-15", start: at(start) });
  });

  it("covers a whole day of 23 or 25 hours when the clocks change", () => {
    const spring = dueDigestDay(at("2026-03-30T07:00:00Z"), "Europe/Berlin");
    expect(spring).toMatchObject({ date: "2026-03-29", start: at("2026-03-28T23:00:00Z") });
    expect(hoursIn(spring)).toBe(23);
    const autumn = dueDigestDay(at("2026-10-26T08:00:00Z"), "Europe/Berlin");
    expect(autumn).toMatchObject({ date: "2026-10-25", start: at("2026-10-24T22:00:00Z") });
    expect(hoursIn(autumn)).toBe(25);
  });

  it("goes at 9:00 on the clock on the day the clocks change too", () => {
    expect(dueDigestDay(at("2026-03-29T06:00:00Z"), "Europe/Berlin")).toBeNull();
    expect(dueDigestDay(at("2026-03-29T07:00:00Z"), "Europe/Berlin")?.date).toBe("2026-03-28");
    expect(dueDigestDay(at("2026-10-25T07:00:00Z"), "Europe/Berlin")).toBeNull();
    expect(dueDigestDay(at("2026-10-25T08:00:00Z"), "Europe/Berlin")?.date).toBe("2026-10-24");
  });

  // Beirut's clocks change at midnight, Lord Howe's by half an hour.
  it.each([
    ["America/New_York", Date.UTC(2026, 2, 1)],
    ["Australia/Lord_Howe", Date.UTC(2026, 2, 29)],
    ["Asia/Beirut", Date.UTC(2026, 2, 22)],
  ])("reports every day with no gap around a clock change in %s", (zone, from) => {
    const days = new Map<string, DigestDay>();
    for (let hour = 0; hour < 14 * 24; hour += 6) {
      const day = dueDigestDay(new Date(from + hour * HOUR), zone);
      if (day) days.set(day.date, day);
    }
    const list = [...days.values()];
    expect(list.length).toBeGreaterThanOrEqual(13);
    expect(list.some((day) => hoursIn(day) !== 24)).toBe(true);
    for (const [index, day] of list.slice(1).entries()) {
      expect(day.start).toEqual(list[index]?.end);
    }
  });

  it("stays due until midnight, for a late run and for a zone changed that day", () => {
    expect(dueDigestDay(at("2026-12-16T23:59:00Z"), "UTC")?.date).toBe("2026-12-15");
    // Changed at 6:00 UTC, before that day's digest went out: it is 15:00 in
    // Tokyo, and the same day is still reported.
    expect(dueDigestDay(at("2026-12-16T06:00:00Z"), "UTC")).toBeNull();
    expect(dueDigestDay(at("2026-12-16T06:00:00Z"), "Asia/Tokyo")?.date).toBe("2026-12-15");
  });

  it("names the same day after a change of zone, so the claim stops a second email", () => {
    const sentInUtc = dueDigestDay(at("2026-12-16T09:00:00Z"), "UTC");
    const laterInNewYork = dueDigestDay(at("2026-12-16T14:00:00Z"), "America/New_York");
    expect(laterInNewYork?.date).toBe(sentInUtc?.date);
  });

  it("counts a zone this server does not know as UTC", () => {
    const now = at("2026-12-16T09:00:00Z");
    expect(dueDigestDay(now, "Nowhere/City")).toEqual(dueDigestDay(now, "UTC"));
  });
});

describe("dailyDigestPreferenceSchema", () => {
  it("accepts only the two form values", () => {
    expect(dailyDigestPreferenceSchema.parse("on")).toBe("on");
    expect(dailyDigestPreferenceSchema.parse("off")).toBe("off");
    expect(() => dailyDigestPreferenceSchema.parse("yes")).toThrow();
  });
});

describe("decideDailyDigestChange", () => {
  it("lets the owner turn the digest on or off", () => {
    expect(decideDailyDigestChange({ role: "owner", mailerEnabled: true, value: "on" })).toEqual({
      ok: true,
      enabled: true,
    });
    expect(decideDailyDigestChange({ role: "owner", mailerEnabled: true, value: "off" })).toEqual({
      ok: true,
      enabled: false,
    });
  });

  it("refuses other members, an instance without a mailer and unknown values", () => {
    expect(decideDailyDigestChange({ role: "member", mailerEnabled: true, value: "on" })).toEqual({
      ok: false,
      error: "notOwner",
    });
    expect(decideDailyDigestChange({ role: "owner", mailerEnabled: false, value: "on" })).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(decideDailyDigestChange({ role: "owner", mailerEnabled: true, value: null })).toEqual({
      ok: false,
      error: "invalid",
    });
  });
});
