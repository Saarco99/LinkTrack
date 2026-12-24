import { describe, expect, it, vi } from "vitest";
import { loadingSince, nextRoundStart, onLoadingStart, startLoading } from "./loading-clock";

describe("the loading clock", () => {
  it("runs from the first part that loads until the last one is there", () => {
    expect(loadingSince()).toBeNull();
    const first = startLoading(100);
    const second = startLoading(250);
    expect(loadingSince()).toBe(100);
    first();
    expect(loadingSince()).toBe(250);
    second();
    expect(loadingSince()).toBeNull();
  });

  it("tells the logo when a part starts, until it stops listening", () => {
    const listener = vi.fn();
    const stop = onLoadingStart(listener);
    startLoading(0)();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    startLoading(0)();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("nextRoundStart", () => {
  it("joins a round that has only just begun", () => {
    expect(nextRoundStart(1000, 1000, 1400)).toBe(1000);
    expect(nextRoundStart(1000, 1100, 1400)).toBe(1000);
    expect(nextRoundStart(1000, 1000 + 1400 * 3 + 50, 1400)).toBe(1000 + 1400 * 3);
  });

  it("waits for the next round when this one is well under way", () => {
    expect(nextRoundStart(1000, 1700, 1400)).toBe(2400);
  });
});
