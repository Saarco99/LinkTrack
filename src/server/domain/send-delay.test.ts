import { describe, expect, it } from "vitest";
import { sendDelaySchema } from "./campaign-review";
import {
  delayMinutes,
  delayParts,
  delayText,
  MAX_SEND_DELAY_MINUTES,
  startDelay,
} from "./send-delay";

const text = (total: number) => delayText(total, (unit, { count }) => `${count} ${unit}`);

describe("send later", () => {
  it("splits a delay into what the wheel shows, and back", () => {
    expect(delayParts(1_625)).toEqual({ days: 1, hours: 3, minutes: 5 });
    expect(delayMinutes({ days: 1, hours: 3, minutes: 5 })).toBe(1_625);
    expect(delayParts(MAX_SEND_DELAY_MINUTES)).toEqual({ days: 6, hours: 23, minutes: 55 });
  });

  it("names only the parts that are there", () => {
    expect(text(180)).toBe("3 hours");
    expect(text(1_625)).toBe("1 days 3 hours 5 minutes");
  });

  it("starts at the delay they share, else at an hour", () => {
    expect(startDelay([180, 180])).toBe(180);
    expect(startDelay([180, null])).toBe(60);
    expect(startDelay([])).toBe(60);
  });

  it("takes steps of five minutes under a week, or no delay", () => {
    for (const good of [null, 5, 180, MAX_SEND_DELAY_MINUTES]) {
      expect(sendDelaySchema.safeParse(good).success).toBe(true);
    }
    for (const bad of [0, -5, 7, 2.5, MAX_SEND_DELAY_MINUTES + 5, "60", undefined]) {
      expect(sendDelaySchema.safeParse(bad).success).toBe(false);
    }
  });
});
