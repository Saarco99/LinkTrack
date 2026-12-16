import { describe, expect, it } from "vitest";
import { dailyDigestPreferenceSchema, previousUtcDay } from "./daily-digest";

describe("previousUtcDay", () => {
  it("returns the previous complete UTC calendar day", () => {
    expect(previousUtcDay(new Date("2026-12-16T08:30:00Z"))).toEqual({
      date: "2026-12-15",
      start: new Date("2026-12-15T00:00:00Z"),
      end: new Date("2026-12-16T00:00:00Z"),
    });
  });

  it("handles month and year boundaries", () => {
    expect(previousUtcDay(new Date("2026-01-01T00:00:00Z")).date).toBe("2025-12-31");
  });
});

describe("dailyDigestPreferenceSchema", () => {
  it("accepts only the two form values", () => {
    expect(dailyDigestPreferenceSchema.parse("on")).toBe("on");
    expect(dailyDigestPreferenceSchema.parse("off")).toBe("off");
    expect(() => dailyDigestPreferenceSchema.parse("yes")).toThrow();
  });
});
