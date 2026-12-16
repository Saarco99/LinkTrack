import { describe, expect, it } from "vitest";
import { nextQueueIndex, previousQueueIndex } from "./audio-queue";

describe("audio queue navigation", () => {
  it("moves forward and stops at the end", () => {
    expect(nextQueueIndex(0, 3)).toBe(1);
    expect(nextQueueIndex(1, 3)).toBe(2);
    expect(nextQueueIndex(2, 3)).toBeNull();
    expect(nextQueueIndex(0, 0)).toBeNull();
  });

  it("moves backward and stops at the beginning", () => {
    expect(previousQueueIndex(2, 3)).toBe(1);
    expect(previousQueueIndex(1, 3)).toBe(0);
    expect(previousQueueIndex(0, 3)).toBeNull();
  });

  it("rejects indices outside the queue", () => {
    expect(nextQueueIndex(-1, 3)).toBeNull();
    expect(previousQueueIndex(3, 3)).toBeNull();
  });
});
