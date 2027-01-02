import { describe, expect, it } from "vitest";
import { addToDay, NOTHING_HEARD, type HeardOnDay } from "./day";

const issuedAt = new Date("2027-01-04T20:00:00Z");
const visit = { issuedAt, now: new Date("2027-01-04T20:10:00Z"), trackDurationMs: 200_000 };
type Report = Parameters<typeof addToDay>[1];
const report = (listenedMs: number, ...events: Report["events"]): Report => ({
  visible: true,
  listenedMs,
  events,
});
const day = (listenedMs: number, played: boolean, depth: number): HeardOnDay => ({
  listenedMs,
  played,
  depth,
});

describe("a day of one person with one track", () => {
  it("has a play after more than 5 seconds", () => {
    expect(addToDay(NOTHING_HEARD, report(5_000, "play_start"), visit)).toEqual({
      ...day(5_000, false, 0),
      isNew: true,
    });
    expect(addToDay(NOTHING_HEARD, report(5_100, "play_start"), visit)).toEqual({
      ...day(5_100, true, 0),
      isNew: true,
    });
  });

  it("keeps the longest visit and the furthest it went, and does not add visits up", () => {
    const first = day(110_000, true, 50);
    expect(addToDay(first, report(40_000, "play_start"), visit)).toEqual({
      ...first,
      isNew: false,
    });
    expect(addToDay(first, report(160_000, "progress_75"), visit)).toEqual({
      ...day(160_000, true, 75),
      isNew: true,
    });
  });

  it("does not believe a jump to the end, or more than the page was open", () => {
    expect(addToDay(NOTHING_HEARD, report(8_000, "play_start", "complete"), visit)).toMatchObject(
      day(8_000, true, 0),
    );
    const early = { ...visit, now: new Date(issuedAt.getTime() + 1_000) };
    expect(addToDay(NOTHING_HEARD, report(180_000, "play_start"), early)).toEqual({
      ...NOTHING_HEARD,
      isNew: false,
    });
  });

  it("has nothing new from a page that is only open", () => {
    expect(addToDay(NOTHING_HEARD, report(0, "page_view"), visit)).toEqual({
      ...NOTHING_HEARD,
      isNew: false,
    });
  });
});
