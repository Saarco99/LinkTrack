import { describe, expect, it } from "vitest";
import { bestMomentInside, jumpsPastEnd, momentRange, turnMoment } from "./best-moment";

describe("bestMomentInside", () => {
  it.each<[string, number, number | null, boolean]>([
    ["before the end", 130, 384_000, true],
    ["in the last second", 19, 20_000, true],
    ["at the end", 20, 20_000, false],
    ["after the end, as when a shorter file was uploaded", 130, 20_000, false],
    ["at the start", 0, 20_000, true],
    ["when the length is not known yet", 130, null, true],
    ["when the player has no length yet", 130, 0, true],
  ])("%s", (_case, seconds, durationMs, expected) => {
    expect(bestMomentInside(seconds, durationMs)).toBe(expected);
  });
});

describe("jumpsPastEnd", () => {
  it.each<[string, number, number, boolean]>([
    ["before the end", 135_000, 150, false],
    ["at the end", 20_000, 20, true],
    ["after the end", 135_000, 20, true],
    ["a file that never says how long it is", 135_000, Number.POSITIVE_INFINITY, false],
    ["a file that has not loaded", 135_000, Number.NaN, false],
  ])("%s", (_case, targetMs, loadedSeconds, expected) => {
    expect(jumpsPastEnd(targetMs, loadedSeconds)).toBe(expected);
  });
});

describe("the wheel of the best moment", () => {
  it("ends just before the end of the track", () => {
    // 6:30 long: the last moment is 6:29.
    expect(momentRange(6 * 60, 390).minutes.at(-1)).toBe(6);
    expect(momentRange(6 * 60, 390).seconds.at(-1)).toBe(29);
    expect(momentRange(5 * 60, 390).seconds.at(-1)).toBe(59);
    // Exactly six minutes long: 5:59 is the last.
    expect(momentRange(0, 360).minutes.at(-1)).toBe(5);
    expect(momentRange(0, null).minutes.at(-1)).toBe(239);
  });

  it("turns one part and keeps the other, inside the track", () => {
    expect(turnMoment(135, { minutes: 3 }, 390)).toBe(195);
    expect(turnMoment(135, { seconds: 50 }, 390)).toBe(170);
    expect(turnMoment(355, { minutes: 6 }, 390)).toBe(389);
    expect(turnMoment(420, {}, 390)).toBe(389);
    expect(turnMoment(420, {}, null)).toBe(420);
  });
});
