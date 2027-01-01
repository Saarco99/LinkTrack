import { describe, expect, it } from "vitest";
import { createDayVisitors, type PageVisit } from "./visitors";

const limits = { browsersAnAddress: 3, browsersAPage: 5, browsersInAll: 7 };
const tonight = new Date("2026-06-01T22:00:00Z");
const visit = (changes: Partial<PageVisit> = {}): PageVisit => ({
  page: "nova",
  day: "2026-06-01",
  dayEnds: tonight,
  ip: "203.0.113.9",
  browser: "Firefox",
  ...changes,
});
/** How many of these visits count. */
const count = (visitors: ReturnType<typeof createDayVisitors>, visits: PageVisit[]) =>
  visits.filter((one) => visitors.isNew(one)).length;
const many = (length: number, one: (index: number) => Partial<PageVisit>) =>
  Array.from({ length }, (_, index) => visit(one(index)));

describe("the visitors of a day", () => {
  it("counts a browser once a day for each page", () => {
    const visitors = createDayVisitors(limits);
    expect(visitors.isNew(visit())).toBe(true);
    expect(visitors.isNew(visit())).toBe(false);
    expect(visitors.isNew(visit({ browser: "Safari" }))).toBe(true);
    expect(visitors.isNew(visit({ ip: "203.0.113.10" }))).toBe(true);
    expect(visitors.isNew(visit({ page: "other" }))).toBe(true);
    expect(visitors.isNew(visit({ day: "2026-06-02" }))).toBe(true);
    expect(visitors.isNew(visit({ day: "2026-06-02" }))).toBe(false);
  });

  it("counts only a few browsers behind one address", () => {
    const visitors = createDayVisitors(limits);
    expect(
      count(
        visitors,
        many(9, (index) => ({ browser: `made up ${index}` })),
      ),
    ).toBe(3);
    // Somebody else still counts.
    expect(visitors.isNew(visit({ ip: "203.0.113.10" }))).toBe(true);
  });

  it("stops at a limit for a page, and at one for all pages", () => {
    const visitors = createDayVisitors(limits);
    const crowd = (page: string) => many(20, (index) => ({ page, ip: `203.0.113.${index}` }));
    expect(count(visitors, crowd("nova"))).toBe(5);
    expect(count(visitors, crowd("other"))).toBe(2);
    expect(count(visitors, crowd("third"))).toBe(0);
    expect(visitors.size()).toBe(7);
  });

  it("forgets everything of a day that is over, and has room again", () => {
    const visitors = createDayVisitors(limits);
    count(
      visitors,
      many(5, (index) => ({ ip: `203.0.113.${index}` })),
    );
    visitors.isNew(visit({ page: "late", dayEnds: new Date("2026-06-02T07:00:00Z") }));
    visitors.forget(new Date(tonight.getTime() - 1));
    expect(visitors.size()).toBe(6);
    visitors.forget(tonight);
    expect(visitors.size()).toBe(1);
    // A new day of a page takes the place of the one before, also without tidying.
    expect(visitors.isNew(visit({ page: "late", day: "2026-06-02" }))).toBe(true);
    expect(visitors.size()).toBe(1);
  });
});
