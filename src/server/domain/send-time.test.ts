import { describe, expect, it } from "vitest";
import type { PacingSettings } from "./pacing";
import { estimateSendTimes, isKnownTimeZone, sendAfter } from "./send-time";

describe("sendAfter", () => {
  const now = new Date("2026-12-15T05:00:00.000Z");

  it("counts the delay of an email from now", () => {
    expect(sendAfter({ now, channel: "email", delayMinutes: 195 })).toEqual(
      new Date("2026-12-15T08:15:00.000Z"),
    );
  });

  it("holds nothing without a delay, or when the artist sends it by hand", () => {
    expect(sendAfter({ now, channel: "email", delayMinutes: null })).toBeNull();
    for (const channel of ["soundcloud", "trackstack", "instagram", "whatsapp"] as const) {
      expect(sendAfter({ now, channel, delayMinutes: 195 })).toBeNull();
    }
  });
});

describe("isKnownTimeZone", () => {
  it("accepts IANA zones the runtime knows and refuses the rest", () => {
    expect(isKnownTimeZone("Europe/Berlin")).toBe(true);
    expect(isKnownTimeZone("UTC")).toBe(true);
    expect(isKnownTimeZone("Europe/Nowhere")).toBe(false);
    expect(isKnownTimeZone("")).toBe(false);
    expect(isKnownTimeZone(null)).toBe(false);
  });
});

describe("estimateSendTimes", () => {
  const settings: PacingSettings = { dailyCap: 3, paceMinSeconds: 60, paceMaxSeconds: 180 };
  const now = new Date("2026-12-15T05:00:00.000Z");

  function estimate(
    queue: { id: string; dueAt: string }[],
    options: { recentSends?: string[]; nextSendAt?: string; pacing?: PacingSettings } = {},
  ) {
    const times = estimateSendTimes({
      now,
      settings: options.pacing ?? settings,
      nextSendAt: options.nextSendAt ? new Date(options.nextSendAt) : null,
      recentSends: (options.recentSends ?? []).map((at) => new Date(at)),
      queue: queue.map((entry) => ({ id: entry.id, dueAt: new Date(entry.dueAt) })),
    });
    return Object.fromEntries([...times].map(([id, at]) => [id, at.toISOString()]));
  }

  it("sends a due message at once and paces the next by the average gap", () => {
    expect(
      estimate([
        { id: "a", dueAt: "2026-12-15T04:00:00.000Z" },
        { id: "b", dueAt: "2026-12-15T04:30:00.000Z" },
      ]),
    ).toEqual({ a: "2026-12-15T05:00:00.000Z", b: "2026-12-15T05:02:00.000Z" });
  });

  it("keeps a later time that the pace does not reach", () => {
    expect(
      estimate([
        { id: "now", dueAt: "2026-12-15T05:00:00.000Z" },
        { id: "later", dueAt: "2026-12-15T08:20:00.000Z" },
      ]),
    ).toEqual({ now: "2026-12-15T05:00:00.000Z", later: "2026-12-15T08:20:00.000Z" });
  });

  it("lets the pace push two people with the same time apart", () => {
    expect(
      estimate([
        { id: "a", dueAt: "2026-12-15T08:00:00.000Z" },
        { id: "b", dueAt: "2026-12-15T08:00:00.000Z" },
      ]),
    ).toEqual({ a: "2026-12-15T08:00:00.000Z", b: "2026-12-15T08:02:00.000Z" });
  });

  it("lets the daily cap win over the time that was picked", () => {
    // Cap 3: the fourth email waits until the first send of the day is
    // 24 hours old: the pace and the cap decide.
    expect(
      estimate([
        { id: "a", dueAt: "2026-12-15T08:00:00.000Z" },
        { id: "b", dueAt: "2026-12-15T08:00:00.000Z" },
        { id: "c", dueAt: "2026-12-15T08:00:00.000Z" },
        { id: "d", dueAt: "2026-12-15T08:00:00.000Z" },
      ]),
    ).toEqual({
      a: "2026-12-15T08:00:00.000Z",
      b: "2026-12-15T08:02:00.000Z",
      c: "2026-12-15T08:04:00.000Z",
      d: "2026-12-16T08:00:00.000Z",
    });
  });

  it("counts sends that already went out against the cap", () => {
    expect(
      estimate([{ id: "a", dueAt: "2026-12-15T08:00:00.000Z" }], {
        recentSends: [
          "2026-12-14T09:00:00.000Z",
          "2026-12-14T09:10:00.000Z",
          "2026-12-14T09:20:00.000Z",
        ],
      }),
    ).toEqual({ a: "2026-12-15T09:00:00.000Z" });
  });

  it("waits for the account's next pace slot", () => {
    expect(
      estimate([{ id: "a", dueAt: "2026-12-15T04:00:00.000Z" }], {
        nextSendAt: "2026-12-15T05:05:00.000Z",
      }),
    ).toEqual({ a: "2026-12-15T05:05:00.000Z" });
  });

  it("orders by due time, then id, as the send queue does", () => {
    expect(
      estimate(
        [
          { id: "b", dueAt: "2026-12-15T04:00:00.000Z" },
          { id: "c", dueAt: "2026-12-15T03:00:00.000Z" },
          { id: "a", dueAt: "2026-12-15T04:00:00.000Z" },
        ],
        { pacing: { dailyCap: 50, paceMinSeconds: 60, paceMaxSeconds: 60 } },
      ),
    ).toEqual({
      c: "2026-12-15T05:00:00.000Z",
      a: "2026-12-15T05:01:00.000Z",
      b: "2026-12-15T05:02:00.000Z",
    });
  });
});
