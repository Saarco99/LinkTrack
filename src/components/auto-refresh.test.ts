import { describe, expect, it } from "vitest";
import { isRefreshDue } from "./auto-refresh";

const pace = { intervalMs: 5000, slowAfterMs: 60_000 };

describe("isRefreshDue", () => {
  it("asks every few seconds at first, and every half minute in a long wait", () => {
    expect(isRefreshDue({ waitingMs: 20_000, askedMs: 5000 }, pace)).toBe(true);
    expect(isRefreshDue({ waitingMs: 20_000, askedMs: 3000 }, pace)).toBe(false);
    expect(isRefreshDue({ waitingMs: 90_000, askedMs: 5000 }, pace)).toBe(false);
    expect(isRefreshDue({ waitingMs: 90_000, askedMs: 30_000 }, pace)).toBe(true);
  });

  it("does not lose a turn to a timer that ran a little early", () => {
    expect(isRefreshDue({ waitingMs: 20_000, askedMs: 4990 }, pace)).toBe(true);
  });

  it("never asks more often in a long wait than before", () => {
    const slowPage = { intervalMs: 45_000, slowAfterMs: 60_000 };
    expect(isRefreshDue({ waitingMs: 90_000, askedMs: 31_000 }, slowPage)).toBe(false);
  });
});
