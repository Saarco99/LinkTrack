import { describe, expect, it } from "vitest";
import { type SendWindow, endOfLocalDay, nextSendWindow } from "./send-window";

// Monday to Friday, 09:00–12:00 local time. Real zones, fictional moments.
const mornings: SendWindow = { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 12 };
const everyDay = [1, 2, 3, 4, 5, 6, 7] as const;

/** When a message ready at `now` may arrive: at once in an open window, else when it opens. */
function at(now: string, timeZone: string, window: SendWindow = mornings) {
  const result = nextSendWindow({ now: new Date(now), timeZone, window });
  if (!result.ok) return result.reason;
  return new Date(Math.max(Date.parse(now), result.opensAt.getTime())).toISOString();
}

describe("the moment a message may arrive", () => {
  it("sends now inside the window", () => {
    // Tuesday 10:00 in Berlin (UTC+1 in December).
    expect(at("2026-12-15T09:00:00.000Z", "Europe/Berlin")).toBe("2026-12-15T09:00:00.000Z");
  });

  it("sends now at the exact opening hour", () => {
    expect(at("2026-12-15T08:00:00.000Z", "Europe/Berlin")).toBe("2026-12-15T08:00:00.000Z");
  });

  it("waits for the window to open later the same day", () => {
    // Tuesday 07:30 in Berlin.
    expect(at("2026-12-15T06:30:00.000Z", "Europe/Berlin")).toBe("2026-12-15T08:00:00.000Z");
  });

  it("moves to the next day at the exact closing hour", () => {
    // Tuesday 12:00 in Berlin: the window is closed.
    expect(at("2026-12-15T11:00:00.000Z", "Europe/Berlin")).toBe("2026-12-16T08:00:00.000Z");
  });

  it("skips the weekend", () => {
    // Friday 15:00 and Saturday 10:00 in Berlin both go to Monday 09:00.
    expect(at("2026-12-18T14:00:00.000Z", "Europe/Berlin")).toBe("2026-12-21T08:00:00.000Z");
    expect(at("2026-12-19T09:00:00.000Z", "Europe/Berlin")).toBe("2026-12-21T08:00:00.000Z");
  });

  it("uses the recipient's date, not the UTC date", () => {
    // Monday 22:00 UTC is already Tuesday 11:00 in Auckland (UTC+13).
    expect(at("2026-12-14T22:00:00.000Z", "Pacific/Auckland")).toBe("2026-12-14T22:00:00.000Z");
    // Tuesday 01:00 UTC is still Monday 17:00 in Los Angeles (UTC-8).
    expect(at("2026-12-15T01:00:00.000Z", "America/Los_Angeles")).toBe("2026-12-15T17:00:00.000Z");
  });

  it("handles offsets that are not whole hours", () => {
    // Tuesday 08:00 in Kolkata (UTC+5:30); 09:00 there is 03:30 UTC.
    expect(at("2026-12-15T02:30:00.000Z", "Asia/Kolkata")).toBe("2026-12-15T03:30:00.000Z");
  });

  it("follows a daylight saving change between now and the window", () => {
    // Friday 13:00 CET; on Monday Berlin is on CEST (UTC+2).
    expect(at("2026-03-27T12:00:00.000Z", "Europe/Berlin")).toBe("2026-03-30T07:00:00.000Z");
  });

  it("opens at the jump when the clock springs forward over the opening hour", () => {
    // 29 March 2026 in Berlin: 02:00 CET jumps to 03:00 CEST at 01:00 UTC.
    const night: SendWindow = { days: everyDay, startHour: 2, endHour: 4 };
    expect(at("2026-03-29T00:30:00.000Z", "Europe/Berlin", night)).toBe("2026-03-29T01:00:00.000Z");
  });

  it("opens at the first of two identical hours when the clock falls back", () => {
    // 25 October 2026 in Berlin: 03:00 CEST falls back to 02:00 CET at
    // 01:00 UTC, so 02:00 local happens first at 00:00 UTC.
    const night: SendWindow = { days: everyDay, startHour: 2, endHour: 3 };
    expect(at("2026-10-24T23:30:00.000Z", "Europe/Berlin", night)).toBe("2026-10-25T00:00:00.000Z");
  });

  it("supports a window that closes at midnight", () => {
    const late: SendWindow = { days: [1], startHour: 22, endHour: 24 };
    // Monday 23:59 in Berlin is inside; Tuesday 00:00 waits a week.
    expect(at("2026-12-21T22:59:00.000Z", "Europe/Berlin", late)).toBe("2026-12-21T22:59:00.000Z");
    expect(at("2026-12-21T23:00:00.000Z", "Europe/Berlin", late)).toBe("2026-12-28T21:00:00.000Z");
  });

  it("waits a full week for a single day that just closed", () => {
    const tuesdays: SendWindow = { days: [2], startHour: 9, endHour: 12 };
    expect(at("2026-12-15T11:30:00.000Z", "Europe/Berlin", tuesdays)).toBe(
      "2026-12-22T08:00:00.000Z",
    );
  });

  it("works in UTC", () => {
    expect(at("2026-12-15T07:00:00.000Z", "UTC")).toBe("2026-12-15T09:00:00.000Z");
  });

  it.each(["", "Mars/Olympus_Mons", "Europe/Nowhere"])("refuses the time zone %j", (timeZone) => {
    expect(at("2026-12-15T09:00:00.000Z", timeZone)).toBe("invalid_time_zone");
  });

  it.each<[string, SendWindow]>([
    ["no days", { days: [], startHour: 9, endHour: 12 }],
    ["an empty range", { days: [1], startHour: 9, endHour: 9 }],
    ["a reversed range", { days: [1], startHour: 12, endHour: 9 }],
    ["a negative hour", { days: [1], startHour: -1, endHour: 9 }],
    ["an hour past midnight", { days: [1], startHour: 9, endHour: 25 }],
    ["a fractional hour", { days: [1], startHour: 9.5, endHour: 12 }],
  ])("refuses a window with %s", (_, window) => {
    expect(at("2026-12-15T09:00:00.000Z", "Europe/Berlin", window)).toBe("invalid_window");
  });
});

describe("nextSendWindow", () => {
  function bounds(now: string, timeZone: string, window: SendWindow = mornings) {
    const result = nextSendWindow({ now: new Date(now), timeZone, window });
    return result.ok
      ? [result.opensAt.toISOString(), result.closesAt.toISOString()]
      : result.reason;
  }

  it("gives the open window, with an opening before now", () => {
    // Tuesday 10:00 in Berlin.
    expect(bounds("2026-12-15T09:00:00.000Z", "Europe/Berlin")).toEqual([
      "2026-12-15T08:00:00.000Z",
      "2026-12-15T11:00:00.000Z",
    ]);
  });

  it("gives the next window once today's has closed", () => {
    expect(bounds("2026-12-15T11:00:00.000Z", "Europe/Berlin")).toEqual([
      "2026-12-16T08:00:00.000Z",
      "2026-12-16T11:00:00.000Z",
    ]);
  });

  it("refuses an unknown zone", () => {
    expect(bounds("2026-12-15T09:00:00.000Z", "Europe/Nowhere")).toBe("invalid_time_zone");
  });
});

describe("the last instant of a day", () => {
  it.each([
    ["America/Los_Angeles", "2030-07-04", "2030-07-05T06:59:59.999Z"],
    ["Asia/Jerusalem", "2030-07-04", "2030-07-04T20:59:59.999Z"],
    ["UTC", "2030-07-04", "2030-07-04T23:59:59.999Z"],
    // The day the clocks go back is 25 hours long.
    ["America/Los_Angeles", "2030-11-03", "2030-11-04T07:59:59.999Z"],
    ["Not/AZone", "2030-07-04", "2030-07-04T23:59:59.999Z"],
  ])("in %s for %s", (timeZone, date, instant) => {
    expect(endOfLocalDay(date, timeZone).toISOString()).toBe(instant);
  });
});
