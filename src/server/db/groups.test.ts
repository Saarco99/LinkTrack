import { describe, expect, it } from "vitest";
import { inGroups } from "./groups";

describe("inGroups", () => {
  it("keeps every item once, in order, and never makes an empty group", () => {
    expect(inGroups([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(inGroups([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(inGroups([], 2)).toEqual([]);
  });
});
