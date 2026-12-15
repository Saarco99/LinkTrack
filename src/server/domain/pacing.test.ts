import { describe, expect, it } from "vitest";
import { DAILY_CAP_WINDOW_MS, type PacingSettings, decideSend, pickNextSendAt } from "./pacing";

const settings: PacingSettings = { dailyCap: 3, paceMinSeconds: 30, paceMaxSeconds: 90 };
const utc = (iso: string) => new Date(iso);
const now = utc("2026-12-15T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60 * 1000;

describe("decideSend, pace", () => {
  it("sends when the account has never sent", () => {
    expect(decideSend({ settings, nextSendAt: null, recentSends: [], now })).toEqual({
      action: "send",
    });
  });

  it("waits for next_send_at", () => {
    const nextSendAt = utc("2026-12-15T12:00:45.000Z");
    expect(decideSend({ settings, nextSendAt, recentSends: [ago(15_000)], now })).toEqual({
      action: "wait",
      until: nextSendAt,
      reason: "pace",
    });
  });

  it("sends at the exact moment next_send_at is reached", () => {
    expect(decideSend({ settings, nextSendAt: now, recentSends: [ago(60_000)], now })).toEqual({
      action: "send",
    });
  });

  it("keeps the minimum gap after the last send even without next_send_at", () => {
    expect(decideSend({ settings, nextSendAt: null, recentSends: [ago(10_000)], now })).toEqual({
      action: "wait",
      until: utc("2026-12-15T12:00:20.000Z"),
      reason: "pace",
    });
  });

  it("keeps the minimum gap when next_send_at was picked under a shorter pace", () => {
    const slower = { ...settings, paceMinSeconds: 120, paceMaxSeconds: 180 };
    expect(
      decideSend({
        settings: slower,
        nextSendAt: utc("2026-12-15T11:59:30.000Z"),
        recentSends: [ago(60_000)],
        now,
      }),
    ).toEqual({ action: "wait", until: utc("2026-12-15T12:01:00.000Z"), reason: "pace" });
  });

  it("allows back-to-back sends when the pace is zero", () => {
    const unpaced = { ...settings, paceMinSeconds: 0, paceMaxSeconds: 0 };
    expect(decideSend({ settings: unpaced, nextSendAt: now, recentSends: [now], now })).toEqual({
      action: "send",
    });
  });
});

describe("decideSend, rolling daily cap", () => {
  it("sends one below the cap", () => {
    expect(
      decideSend({ settings, nextSendAt: null, recentSends: [ago(3 * HOUR), ago(HOUR)], now }),
    ).toEqual({ action: "send" });
  });

  it("waits exactly at the cap until the oldest send turns 24 hours old", () => {
    const oldest = ago(20 * HOUR);
    expect(
      decideSend({
        settings,
        nextSendAt: null,
        recentSends: [ago(HOUR), oldest, ago(2 * HOUR)],
        now,
      }),
    ).toEqual({
      action: "wait",
      until: new Date(oldest.getTime() + DAILY_CAP_WINDOW_MS),
      reason: "daily_cap",
    });
  });

  it("no longer counts a send that is exactly 24 hours old", () => {
    expect(
      decideSend({
        settings,
        nextSendAt: null,
        recentSends: [ago(DAILY_CAP_WINDOW_MS), ago(2 * HOUR), ago(HOUR)],
        now,
      }),
    ).toEqual({ action: "send" });
  });

  it("still counts a send one millisecond younger than 24 hours", () => {
    expect(
      decideSend({
        settings,
        nextSendAt: null,
        recentSends: [ago(DAILY_CAP_WINDOW_MS - 1), ago(2 * HOUR), ago(HOUR)],
        now,
      }),
    ).toEqual({ action: "wait", until: utc("2026-12-15T12:00:00.001Z"), reason: "daily_cap" });
  });

  it("is not changed by older sends the caller passes in", () => {
    expect(
      decideSend({
        settings,
        nextSendAt: null,
        recentSends: [ago(30 * HOUR), ago(25 * HOUR), ago(24 * HOUR + 1), ago(HOUR)],
        now,
      }),
    ).toEqual({ action: "send" });
  });

  it("waits for enough sends to age out after the cap was lowered", () => {
    const lowered = { ...settings, dailyCap: 2 };
    // Four sends in the window and a cap of 2: three must age out, so the
    // wait ends when the second most recent (20 hours ago) turns 24 hours old.
    expect(
      decideSend({
        settings: lowered,
        nextSendAt: null,
        recentSends: [ago(22 * HOUR), ago(HOUR), ago(20 * HOUR), ago(21 * HOUR)],
        now,
      }),
    ).toEqual({ action: "wait", until: utc("2026-12-15T16:00:00.000Z"), reason: "daily_cap" });
  });

  it("counts elapsed hours across a daylight saving change, not calendar days", () => {
    // Central Europe moves its clocks forward at 2026-03-29T01:00Z. The cap
    // still waits exactly 24 hours of real time.
    const firstSend = utc("2026-03-28T12:00:00.000Z");
    const cap1 = { ...settings, dailyCap: 1 };
    expect(
      decideSend({
        settings: cap1,
        nextSendAt: null,
        recentSends: [firstSend],
        now: utc("2026-03-29T11:00:00.000Z"),
      }),
    ).toEqual({ action: "wait", until: utc("2026-03-29T12:00:00.000Z"), reason: "daily_cap" });
  });
});

describe("decideSend, both limits", () => {
  it("reports the limit that ends later", () => {
    const nextSendAt = utc("2026-12-15T13:00:00.000Z");
    const recentSends = [ago(23.5 * HOUR), ago(2 * HOUR), ago(HOUR)];
    expect(decideSend({ settings, nextSendAt, recentSends, now })).toEqual({
      action: "wait",
      until: nextSendAt,
      reason: "pace",
    });
    expect(
      decideSend({ settings, nextSendAt: utc("2026-12-15T12:10:00.000Z"), recentSends, now }),
    ).toEqual({ action: "wait", until: utc("2026-12-15T12:30:00.000Z"), reason: "daily_cap" });
  });

  it("reports the daily cap when both end at the same moment", () => {
    const recentSends = [ago(23.5 * HOUR), ago(2 * HOUR), ago(HOUR)];
    expect(
      decideSend({ settings, nextSendAt: utc("2026-12-15T12:30:00.000Z"), recentSends, now }),
    ).toEqual({ action: "wait", until: utc("2026-12-15T12:30:00.000Z"), reason: "daily_cap" });
  });
});

describe("pickNextSendAt", () => {
  const sentAt = utc("2026-12-15T12:00:00.000Z");
  const gapSeconds = (random: () => number, pacing: PacingSettings = settings) =>
    (pickNextSendAt({ settings: pacing, sentAt, random }).getTime() - sentAt.getTime()) / 1000;

  it("spreads the gap over every whole second from min to max", () => {
    const span = settings.paceMaxSeconds - settings.paceMinSeconds + 1;
    const gaps = Array.from({ length: span }, (_, k) => gapSeconds(() => (k + 0.5) / span));
    expect(gaps).toEqual(Array.from({ length: span }, (_, k) => 30 + k));
  });

  it("reaches both ends of the range", () => {
    expect(gapSeconds(() => 0)).toBe(30);
    expect(gapSeconds(() => 0.999_999)).toBe(90);
  });

  it("uses the exact gap when min equals max", () => {
    const fixed = { ...settings, paceMinSeconds: 45, paceMaxSeconds: 45 };
    for (const r of [0, 0.5, 0.999_999]) expect(gapSeconds(() => r, fixed)).toBe(45);
  });

  it("keeps a faulty random source inside the range", () => {
    expect(gapSeconds(() => 1)).toBe(90);
    expect(gapSeconds(() => 7)).toBe(90);
    expect(gapSeconds(() => -0.5)).toBe(30);
    expect(gapSeconds(() => Number.NaN)).toBe(30);
  });

  it("returns a UTC instant", () => {
    expect(pickNextSendAt({ settings, sentAt, random: () => 0.5 }).toISOString()).toBe(
      "2026-12-15T12:01:00.000Z",
    );
  });
});

describe("pacing over a busy day", () => {
  // A small deterministic generator, so the run is the same every time.
  function seeded(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
  }

  it("never breaks the gap or the cap", () => {
    const pacing = { dailyCap: 5, paceMinSeconds: 30, paceMaxSeconds: 90 };
    const random = seeded(42);
    const sends: Date[] = [];
    let nextSendAt: Date | null = null;
    let clock = utc("2026-12-15T08:00:00.000Z");

    while (sends.length < 12) {
      const recentSends = sends.filter((s) => s.getTime() > clock.getTime() - DAILY_CAP_WINDOW_MS);
      const decision = decideSend({ settings: pacing, nextSendAt, recentSends, now: clock });
      if (decision.action === "wait") {
        expect(decision.until.getTime()).toBeGreaterThan(clock.getTime());
        clock = decision.until;
        continue;
      }
      sends.push(clock);
      nextSendAt = pickNextSendAt({ settings: pacing, sentAt: clock, random });
    }

    for (let i = 1; i < sends.length; i++) {
      const gap = sends[i]!.getTime() - sends[i - 1]!.getTime();
      expect(gap).toBeGreaterThanOrEqual(30_000);
    }
    for (const send of sends) {
      const inWindow = sends.filter(
        (s) => s.getTime() <= send.getTime() && s.getTime() > send.getTime() - DAILY_CAP_WINDOW_MS,
      );
      expect(inWindow.length).toBeLessThanOrEqual(pacing.dailyCap);
    }
    // The sixth send waits for the first to turn 24 hours old, to the millisecond.
    expect(sends[5]!.getTime() - sends[0]!.getTime()).toBe(DAILY_CAP_WINDOW_MS);
  });
});
