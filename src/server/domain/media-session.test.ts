import { describe, expect, it } from "vitest";
import { lockScreenPosition, skipTarget } from "./media-session";

describe("lockScreenPosition", () => {
  it("tells the phone the length and the place in seconds", () => {
    expect(lockScreenPosition(30_500, 180_000)).toEqual({
      duration: 180,
      position: 30.5,
      playbackRate: 1,
    });
  });

  it("never places the mark past the end or before the start, which phones refuse", () => {
    expect(lockScreenPosition(181_000, 180_000)?.position).toBe(180);
    expect(lockScreenPosition(-5, 180_000)?.position).toBe(0);
  });

  it("says nothing while the length is unknown", () => {
    for (const length of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(lockScreenPosition(1000, length)).toBeNull();
    }
  });
});

describe("skipTarget", () => {
  it("jumps 10 seconds unless the phone asks for another step", () => {
    expect(skipTarget(60_000, 180_000, "forward")).toBe(70_000);
    expect(skipTarget(60_000, 180_000, "backward")).toBe(50_000);
    expect(skipTarget(60_000, 180_000, "forward", 15)).toBe(75_000);
  });

  it("stays within the track", () => {
    expect(skipTarget(5_000, 180_000, "backward")).toBe(0);
    expect(skipTarget(175_000, 180_000, "forward")).toBe(180_000);
    // Length unknown: forward is not limited.
    expect(skipTarget(175_000, 0, "forward")).toBe(185_000);
  });
});
