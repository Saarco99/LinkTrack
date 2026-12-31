import { describe, expect, it } from "vitest";
import { rolesShown, shownNumbers } from "./pool-feed";

describe("the numbers everybody reads", () => {
  it("shows them from 5 listeners on, and never more than three", () => {
    const numbers = { listeners: 4, likes: 3, wouldPlay: 1, wentOn: 2, heardMost: 2 };
    expect(shownNumbers(numbers)).toBeNull();
    expect(shownNumbers({ ...numbers, listeners: 5 })).toEqual({
      listeners: 5,
      likes: 3,
      wouldPlay: 1,
    });
  });
});

describe("who listens, for the artist", () => {
  const roles = (counts: Record<string, number>, total?: number) =>
    rolesShown(
      Object.entries(counts).map(([role, listeners]) => ({ role, listeners })),
      total ?? Object.values(counts).reduce((sum, count) => sum + count, 0),
    ).map(({ role, listeners }) => `${role} ${listeners}`);

  it("puts the most first and small groups together", () => {
    expect(roles({ producer: 5, dj: 9, label: 2, press: 1 })).toEqual([
      "dj 9",
      "producer 5",
      "others 3",
    ]);
  });

  it("does not give a small group away by leaving it alone under others", () => {
    expect(roles({ dj: 9, producer: 5, label: 1 })).toEqual(["dj 9", "others 6"]);
    expect(roles({ dj: 3, label: 1 })).toEqual(["others 4"]);
  });

  it("counts listeners who left under others", () => {
    expect(roles({ dj: 4 }, 10)).toEqual(["dj 4", "others 6"]);
    expect(roles({ dj: 4 }, 4)).toEqual(["dj 4"]);
    expect(roles({})).toEqual([]);
  });

  it("says no role at all while there are only one or two people", () => {
    expect(roles({ dj: 1 })).toEqual(["others 1"]);
    expect(roles({ dj: 1, label: 1 })).toEqual(["others 2"]);
  });
});
