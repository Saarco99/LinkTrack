import { describe, expect, it } from "vitest";
import { calendarDaySchema } from "./calendar-day";

describe("calendarDaySchema", () => {
  it("takes a real day", () => {
    expect(calendarDaySchema.safeParse("2030-07-04").success).toBe(true);
    expect(calendarDaySchema.safeParse("2028-02-29").success).toBe(true);
  });

  it.each(["0026-01-05", "1999-12-31", "9999-01-01", "2030-02-30", "4 July 2030", ""])(
    "refuses %j",
    (value) => {
      expect(calendarDaySchema.safeParse(value).success).toBe(false);
    },
  );
});
