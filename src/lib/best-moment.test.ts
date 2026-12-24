import { describe, expect, it } from "vitest";
import { bestMomentInside } from "./best-moment";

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
