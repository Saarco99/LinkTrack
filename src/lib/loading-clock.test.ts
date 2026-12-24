import { describe, expect, it, vi } from "vitest";
import {
  loadingSince,
  MOVES_AFTER_MS,
  nextRoundStart,
  onLoadingStart,
  startLoading,
  stopLoading,
} from "./loading-clock";

describe("the loading clock", () => {
  it("runs from the first part that loads until the last one is there", () => {
    const [first, second] = [{ isConnected: true }, { isConnected: true }];
    expect(loadingSince()).toBeNull();
    startLoading(first, 100);
    startLoading(second, 250);
    expect(loadingSince()).toBe(100);
    stopLoading(first);
    expect(loadingSince()).toBe(250);
    stopLoading(second);
    expect(loadingSince()).toBeNull();
  });

  it("stops for bars that were taken off the page without a word", () => {
    const bars = { isConnected: true };
    startLoading(bars, 100);
    bars.isConnected = false;
    expect(loadingSince()).toBeNull();
  });

  it("tells the logo once when a part starts, until it stops listening", () => {
    const listener = vi.fn();
    const stop = onLoadingStart(listener);
    const bars = { isConnected: true };
    startLoading(bars, 0);
    startLoading(bars, 40);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(loadingSince()).toBe(0);
    stopLoading(bars);
    stop();
    startLoading(bars, 0);
    expect(listener).toHaveBeenCalledTimes(1);
    stopLoading(bars);
  });
});

describe("nextRoundStart", () => {
  const first = 1000 + MOVES_AFTER_MS;

  it("waits before the first round, longer than React holds a placeholder", () => {
    expect(MOVES_AFTER_MS).toBeGreaterThan(300);
    expect(nextRoundStart(1000, 1000, 1400)).toBe(first);
    expect(nextRoundStart(1000, first, 1400)).toBe(first);
  });

  it("joins a round that has only just begun", () => {
    expect(nextRoundStart(1000, first + 100, 1400)).toBe(first);
    expect(nextRoundStart(1000, first + 1400 * 3 + 50, 1400)).toBe(first + 1400 * 3);
  });

  it("waits for the next round when this one is well under way", () => {
    expect(nextRoundStart(1000, first + 700, 1400)).toBe(first + 1400);
  });
});
