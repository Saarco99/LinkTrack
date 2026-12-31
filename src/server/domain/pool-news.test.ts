import { describe, expect, it } from "vitest";
import { artistNewsDue, messagesToEmail, type StayFacts } from "./pool-news";

const quiet: StayFacts = { over: false, inTopTen: false, listeners: 0, told: [] };

describe("news for the artist", () => {
  it("is the Top 10 and the end, each once for a stay", () => {
    expect(artistNewsDue(quiet)).toEqual([]);
    const top = { kind: "top_ten", number: null } as const;
    const over = { kind: "time_over", number: null } as const;
    expect(artistNewsDue({ ...quiet, inTopTen: true, over: true })).toEqual([top, over]);
    expect(artistNewsDue({ ...quiet, inTopTen: true, over: true, told: [top] })).toEqual([over]);
    expect(artistNewsDue({ ...quiet, inTopTen: true, over: true, told: [top, over] })).toEqual([]);
  });

  it("is each step of listeners, and only the highest one when several came at once", () => {
    const step = (number: number) => ({ kind: "listeners", number }) as const;
    const due = (listeners: number, ...told: number[]) =>
      artistNewsDue({ ...quiet, listeners, told: told.map(step) });
    expect(due(9)).toEqual([]);
    expect(due(10)).toEqual([step(10)]);
    expect(due(24, 10)).toEqual([]);
    expect(due(60)).toEqual([step(50)]);
    expect(due(60, 50)).toEqual([]);
    expect(due(60, 10)).toEqual([step(50)]);
    expect(due(5000, 500)).toEqual([step(1000)]);
    // A number that went down says nothing, and coming back up neither.
    expect(due(12, 25)).toEqual([]);
  });
});

describe("the daily email", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  const due = (waiting: Date[], emailedAt: Date | null = null) =>
    messagesToEmail({ waiting, emailedAt, now });

  it("counts what waits, once a message waited for an hour", () => {
    expect(due([])).toBe(0);
    expect(due([ago(0.5)])).toBe(0);
    expect(due([ago(0.5), ago(2)])).toBe(2);
  });

  it("goes once a day at most, and not again about the same messages", () => {
    expect(due([ago(2)], ago(23))).toBe(0);
    expect(due([ago(2)], ago(24))).toBe(1);
    expect(due([ago(30)], ago(25))).toBe(0);
    // Something new since then: it names everything that waits.
    expect(due([ago(30), ago(3)], ago(25))).toBe(2);
  });
});
