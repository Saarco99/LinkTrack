import { describe, expect, it } from "vitest";
import {
  linkScore,
  NO_WARMTH,
  rankByWarmth,
  warmContactIds,
  warmthOf,
  type LinkActivity,
} from "./warmth";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));

function link(overrides: Partial<LinkActivity> = {}): LinkActivity {
  return {
    sentAt: day(1),
    opened: false,
    plays: 0,
    maxDepthPercent: 0,
    completed: false,
    willPlay: null,
    ...overrides,
  };
}

describe("linkScore", () => {
  it("rises with how far the person got", () => {
    expect(linkScore(link())).toBe(0);
    expect(linkScore(link({ opened: true }))).toBe(1);
    expect(linkScore(link({ opened: true, plays: 1, maxDepthPercent: 10 }))).toBe(2);
    expect(linkScore(link({ opened: true, plays: 1, maxDepthPercent: 75 }))).toBe(3);
    expect(linkScore(link({ opened: true, plays: 1, maxDepthPercent: 90 }))).toBe(4);
    expect(linkScore(link({ opened: true, plays: 1, completed: true }))).toBe(4);
  });

  it("counts a promise to play as the strongest signal", () => {
    expect(linkScore(link({ opened: true, willPlay: "yes" }))).toBe(4);
    expect(linkScore(link({ opened: true, willPlay: "no" }))).toBe(1);
  });
});

describe("warmthOf", () => {
  it("is cold for someone who never got a promo", () => {
    expect(warmthOf([])).toEqual(NO_WARMTH);
  });

  it("is warm after one promo heard to the end", () => {
    expect(warmthOf([link({ opened: true, plays: 1, completed: true })])).toEqual({
      score: 100,
      warm: true,
      sent: 1,
      opened: 1,
      finished: 1,
    });
  });

  it("is not warm for someone who only opens", () => {
    const result = warmthOf([link({ opened: true }), link({ opened: true, sentAt: day(2) })]);
    expect(result.score).toBe(25);
    expect(result.warm).toBe(false);
    expect(result.opened).toBe(2);
    expect(result.finished).toBe(0);
  });

  it("averages, so one ignored promo among finished ones keeps them warm", () => {
    const heard = (n: number) => link({ sentAt: day(n), opened: true, plays: 1, completed: true });
    const result = warmthOf([heard(1), heard(2), heard(3), link({ sentAt: day(4) })]);
    expect(result.score).toBe(75);
    expect(result.warm).toBe(true);
  });

  it("only counts the five most recent promos", () => {
    const old = Array.from({ length: 5 }, (_, i) =>
      link({ sentAt: day(i + 1), opened: true, completed: true }),
    );
    const recent = Array.from({ length: 5 }, (_, i) => link({ sentAt: day(i + 10) }));
    const result = warmthOf([...old, ...recent]);
    expect(result.score).toBe(0);
    expect(result.sent).toBe(10);
    expect(result.finished).toBe(5);
  });

  it("sits on the line at 70", () => {
    // 4 + 4 + 3 + 3 + 0 = 14 of 20 → 70.
    const result = warmthOf([
      link({ sentAt: day(1), completed: true }),
      link({ sentAt: day(2), completed: true }),
      link({ sentAt: day(3), maxDepthPercent: 80 }),
      link({ sentAt: day(4), maxDepthPercent: 80 }),
      link({ sentAt: day(5) }),
    ]);
    expect(result.score).toBe(70);
    expect(result.warm).toBe(true);
  });
});

describe("rankByWarmth and warmContactIds", () => {
  const warmth = new Map([
    ["cold", { score: 10, warm: false, sent: 2, opened: 1, finished: 0 }],
    ["hot", { score: 100, warm: true, sent: 1, opened: 1, finished: 1 }],
    ["warm", { score: 75, warm: true, sent: 4, opened: 3, finished: 3 }],
    ["warmer-tie", { score: 75, warm: true, sent: 4, opened: 4, finished: 4 }],
  ]);

  it("ranks warmest first, ties by finished promos", () => {
    expect(rankByWarmth(warmth)).toEqual(["hot", "warmer-tie", "warm", "cold"]);
  });

  it("keeps only the warm ones", () => {
    expect(warmContactIds(warmth)).toEqual(["hot", "warmer-tie", "warm"]);
  });
});
