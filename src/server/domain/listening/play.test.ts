import { describe, expect, it } from "vitest";
import { countsAsPlay, PLAY_MIN_LISTENED_MS } from "./play";

describe("countsAsPlay", () => {
  it("needs more than five seconds of real listening", () => {
    expect(PLAY_MIN_LISTENED_MS).toBe(5000);
    expect(countsAsPlay(0)).toBe(false);
    expect(countsAsPlay(4999)).toBe(false);
    // "More than 5 seconds": exactly five is not enough.
    expect(countsAsPlay(5000)).toBe(false);
    expect(countsAsPlay(5001)).toBe(true);
    expect(countsAsPlay(180_000)).toBe(true);
  });
});
