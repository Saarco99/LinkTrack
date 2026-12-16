import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_DELAY_DAYS,
  FOLLOW_UP_MAX_AGE_DAYS,
  defaultFollowUpAt,
  followUpSentAfter,
  latestFollowUpAt,
  formatDateTimeLocal,
  followUpSubject,
  parseDateTimeLocal,
} from "./follow-ups";

describe("follow-up draft timing", () => {
  it("defaults to seven days after sending and rounds up to a picker minute", () => {
    const sentAt = new Date("2026-03-01T10:15:30.000Z");
    expect(FOLLOW_UP_DELAY_DAYS).toBe(7);
    expect(defaultFollowUpAt(sentAt)).toEqual(new Date("2026-03-08T10:16:00.000Z"));
  });

  it("stops drafting thirty days after sending", () => {
    const sentAt = new Date("2026-03-01T10:15:30.000Z");
    expect(FOLLOW_UP_MAX_AGE_DAYS).toBe(30);
    expect(latestFollowUpAt(sentAt)).toEqual(new Date("2026-03-31T09:15:00.000Z"));
    expect(followUpSentAfter(new Date("2026-03-31T10:15:30.000Z"))).toEqual(sentAt);
  });

  it("adds a reply prefix without exceeding the message subject limit", () => {
    expect(followUpSubject("Re: ", "A track")).toBe("Re: A track");
    expect(followUpSubject("Re: ", "a".repeat(200))).toHaveLength(200);
  });

  it("formats and parses a workspace-local date and time", () => {
    const date = new Date("2026-12-15T08:30:00.000Z");
    const input = formatDateTimeLocal(date, "Europe/Berlin");
    expect(input).toBe("2026-12-15T09:30");
    if (!input) throw new Error("expected valid fixture time zone");
    expect(parseDateTimeLocal(input, "Europe/Berlin")).toEqual({ ok: true, date });
  });

  it("chooses the first instance of an ambiguous daylight-saving time", () => {
    expect(parseDateTimeLocal("2026-10-25T02:30", "Europe/Berlin")).toEqual({
      ok: true,
      date: new Date("2026-10-25T00:30:00.000Z"),
    });
  });

  it("refuses a local time skipped by the daylight-saving transition", () => {
    expect(parseDateTimeLocal("2026-03-29T02:30", "Europe/Berlin")).toEqual({
      ok: false,
      reason: "invalid_date_time",
    });
  });

  it("rejects malformed dates and unknown time zones", () => {
    expect(parseDateTimeLocal("2026-02-30T12:00", "UTC")).toEqual({
      ok: false,
      reason: "invalid_date_time",
    });
    expect(parseDateTimeLocal("2026-12-15T12:00", "Mars/Olympus_Mons")).toEqual({
      ok: false,
      reason: "invalid_time_zone",
    });
  });
});
