import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { moveItem } from "./release-order";
import { releaseInputSchema } from "./releases";

const ids = (count: number) => Array.from({ length: count }, () => randomUUID());
const firstIssue = (input: unknown) =>
  releaseInputSchema.safeParse(input).error?.issues[0]?.message;

describe("releaseInputSchema", () => {
  it("takes 2 to 20 tracks and keeps their order", () => {
    for (const count of [2, 20]) {
      const trackIds = ids(count);
      expect(releaseInputSchema.parse({ title: " Low Tide EP ", trackIds })).toEqual({
        title: "Low Tide EP",
        trackIds,
      });
    }
  });

  it("refuses too few, too many and repeated tracks", () => {
    expect(firstIssue({ title: "EP", trackIds: ids(1) })).toBe("tooFewTracks");
    expect(firstIssue({ title: "EP", trackIds: ids(21) })).toBe("tooManyTracks");
    const [id] = ids(1);
    expect(firstIssue({ title: "EP", trackIds: [id, id] })).toBe("duplicateTrack");
  });

  it("needs a title and real ids", () => {
    expect(firstIssue({ title: "  ", trackIds: ids(2) })).toBe("required");
    expect(firstIssue({ title: "x".repeat(201), trackIds: ids(2) })).toBe("tooLong");
    expect(firstIssue({ title: "EP", trackIds: ["a", "b"] })).toBe("invalidChoice");
  });
});

describe("moveItem", () => {
  const list = ["a", "b", "c", "d"];

  it("moves an item up and down", () => {
    expect(moveItem(list, 2, 0)).toEqual(["c", "a", "b", "d"]);
    expect(moveItem(list, 0, 3)).toEqual(["b", "c", "d", "a"]);
  });

  it("changes nothing outside the list, and never the original", () => {
    expect(moveItem(list, 0, -1)).toEqual(list);
    expect(moveItem(list, 3, 4)).toEqual(list);
    moveItem(list, 0, 1);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });
});
