import { describe, expect, it } from "vitest";
import {
  MORNING_WINDOW,
  deliverySpread,
  estimateSendTimes,
  isKnownTimeZone,
  planDelivery,
  sendAfterOf,
  type DeliveryPlan,
} from "./morning-delivery";
import type { PacingSettings } from "./pacing";

// Real zones, fictional moments. December: Berlin is UTC+1, New York UTC-5.
function plan(
  overrides: Partial<Omit<Parameters<typeof planDelivery>[0], "now">> & { now: string },
) {
  const { now, ...rest } = overrides;
  return planDelivery({
    channel: "email",
    deliverInMorning: true,
    delayMinutes: null,
    timeZone: "Europe/Berlin",
    spread: 0,
    ...rest,
    now: new Date(now),
  });
}

function morningAt(result: DeliveryPlan): string {
  if (result.kind !== "morning") throw new Error(`expected a morning plan, got ${result.kind}`);
  return result.at.toISOString();
}

describe("MORNING_WINDOW", () => {
  it("is 09:00 to 11:00 on every day of the week", () => {
    expect(MORNING_WINDOW).toEqual({ days: [1, 2, 3, 4, 5, 6, 7], startHour: 9, endHour: 11 });
  });
});

describe("planDelivery", () => {
  it("puts a delay of the person's own before their morning", () => {
    const now = "2026-12-15T05:00:00.000Z";
    const later = { kind: "later", at: new Date("2026-12-15T08:15:00.000Z") };
    expect(plan({ now, delayMinutes: 195 })).toEqual(later);
    expect(plan({ now, delayMinutes: 195, deliverInMorning: false, timeZone: null })).toEqual(
      later,
    );
    expect(sendAfterOf(plan({ now, delayMinutes: 195 }))).toEqual(later.at);
    // Sent by hand: the artist picks the moment.
    expect(plan({ now, delayMinutes: 195, channel: "whatsapp" })).toEqual({
      kind: "now",
      reason: "not_email",
    });
  });

  it("waits for the window to open later today", () => {
    // Tuesday 06:00 in Berlin; spread 0 is the opening minute.
    expect(morningAt(plan({ now: "2026-12-15T05:00:00.000Z" }))).toBe("2026-12-15T08:00:00.000Z");
  });

  it("spreads people inside the two hours", () => {
    const now = "2026-12-15T05:00:00.000Z";
    expect(morningAt(plan({ now, spread: 0.5 }))).toBe("2026-12-15T09:00:00.000Z");
    expect(morningAt(plan({ now, spread: 0.25 }))).toBe("2026-12-15T08:30:00.000Z");
    // Just under 1 stays inside the window, on a whole second.
    expect(morningAt(plan({ now, spread: 0.9999999 }))).toBe("2026-12-15T09:59:59.000Z");
  });

  it("goes at once when the window is open and the person's slot has passed", () => {
    // Tuesday 10:30 in Berlin; slot 09:30 is behind us, 10:45 is not.
    const now = "2026-12-15T09:30:00.000Z";
    expect(morningAt(plan({ now, spread: 0.25 }))).toBe(now);
    expect(morningAt(plan({ now, spread: 0.875 }))).toBe("2026-12-15T09:45:00.000Z");
  });

  it("moves to tomorrow's window once today's has closed", () => {
    // Tuesday 11:00 in Berlin: closed. Wednesday 09:00 is 08:00 UTC.
    expect(morningAt(plan({ now: "2026-12-15T10:00:00.000Z" }))).toBe("2026-12-16T08:00:00.000Z");
    // Tuesday 23:30 in Berlin.
    expect(morningAt(plan({ now: "2026-12-15T22:30:00.000Z", spread: 0.5 }))).toBe(
      "2026-12-16T09:00:00.000Z",
    );
  });

  it("has no weekend rule", () => {
    // Friday 15:00 in Berlin goes on Saturday morning, not Monday.
    expect(morningAt(plan({ now: "2026-12-18T14:00:00.000Z" }))).toBe("2026-12-19T08:00:00.000Z");
  });

  it("uses the recipient's own date and clock", () => {
    // 20:00 UTC on Tuesday is 15:00 in New York: Wednesday 09:00 there.
    expect(morningAt(plan({ now: "2026-12-15T20:00:00.000Z", timeZone: "America/New_York" }))).toBe(
      "2026-12-16T14:00:00.000Z",
    );
    // 21:00 UTC on Tuesday is already Wednesday 10:00 in Auckland (UTC+13).
    expect(morningAt(plan({ now: "2026-12-15T21:00:00.000Z", timeZone: "Pacific/Auckland" }))).toBe(
      "2026-12-15T21:00:00.000Z",
    );
  });

  it("follows a spring-forward change before the window", () => {
    // Saturday 28 March 2026, 12:00 CET. Berlin moves to CEST (UTC+2)
    // overnight, so Sunday 09:00 is 07:00 UTC, not 08:00.
    expect(morningAt(plan({ now: "2026-03-28T11:00:00.000Z" }))).toBe("2026-03-29T07:00:00.000Z");
  });

  it("follows a fall-back change before the window", () => {
    // Saturday 24 October 2026, 12:00 CEST. Sunday is on CET (UTC+1).
    expect(morningAt(plan({ now: "2026-10-24T10:00:00.000Z", spread: 0.5 }))).toBe(
      "2026-10-25T09:00:00.000Z",
    );
  });

  it("follows the change in New York, which falls on another date", () => {
    // Saturday 7 March 2026, 12:00 EST. Sunday 8 March is on EDT (UTC-4).
    expect(morningAt(plan({ now: "2026-03-07T17:00:00.000Z", timeZone: "America/New_York" }))).toBe(
      "2026-03-08T13:00:00.000Z",
    );
  });

  it("sends as today when the time zone is unknown", () => {
    expect(plan({ now: "2026-12-15T05:00:00.000Z", timeZone: null })).toEqual({
      kind: "now",
      reason: "no_time_zone",
    });
    expect(plan({ now: "2026-12-15T05:00:00.000Z", timeZone: "  " })).toEqual({
      kind: "now",
      reason: "no_time_zone",
    });
  });

  it.each(["Mars/Olympus_Mons", "Europe/Nowhere", "not a zone"])(
    "sends as today with the invalid time zone %j",
    (timeZone) => {
      expect(plan({ now: "2026-12-15T05:00:00.000Z", timeZone })).toEqual({
        kind: "now",
        reason: "invalid_time_zone",
      });
    },
  );

  it("sends as today when the campaign switch is off", () => {
    expect(plan({ now: "2026-12-15T05:00:00.000Z", deliverInMorning: false })).toEqual({
      kind: "now",
      reason: "switched_off",
    });
  });

  it.each(["soundcloud", "trackstack"] as const)("leaves %s, sent by hand, alone", (channel) => {
    expect(plan({ now: "2026-12-15T05:00:00.000Z", channel })).toEqual({
      kind: "now",
      reason: "not_email",
    });
  });

  it("keeps a faulty spread inside the window", () => {
    const now = "2026-12-15T05:00:00.000Z";
    expect(morningAt(plan({ now, spread: -3 }))).toBe("2026-12-15T08:00:00.000Z");
    expect(morningAt(plan({ now, spread: 7 }))).toBe("2026-12-15T09:59:59.000Z");
    expect(morningAt(plan({ now, spread: Number.NaN }))).toBe("2026-12-15T08:00:00.000Z");
  });
});

describe("sendAfterOf", () => {
  it("is the morning slot, or null to send as soon as the pace allows", () => {
    const at = new Date("2026-12-15T08:00:00.000Z");
    expect(sendAfterOf({ kind: "morning", at })).toBe(at);
    expect(sendAfterOf({ kind: "now", reason: "no_time_zone" })).toBeNull();
  });
});

describe("deliverySpread", () => {
  it("is the same for the same message, so the preview matches the send", () => {
    const id = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";
    expect(deliverySpread(id)).toBe(deliverySpread(id));
  });

  it("stays in [0, 1) and differs between messages", () => {
    const spreads = Array.from({ length: 200 }, (_, index) =>
      deliverySpread(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
    );
    for (const spread of spreads) {
      expect(spread).toBeGreaterThanOrEqual(0);
      expect(spread).toBeLessThan(1);
    }
    expect(new Set(spreads).size).toBe(spreads.length);
    // Ids that differ only at the end still land all over the window.
    expect(spreads.filter((spread) => spread < 0.5).length).toBeGreaterThan(60);
    expect(spreads.filter((spread) => spread >= 0.5).length).toBeGreaterThan(60);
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

  it("keeps a morning slot that the pace does not reach", () => {
    expect(
      estimate([
        { id: "now", dueAt: "2026-12-15T05:00:00.000Z" },
        { id: "berlin", dueAt: "2026-12-15T08:20:00.000Z" },
      ]),
    ).toEqual({ now: "2026-12-15T05:00:00.000Z", berlin: "2026-12-15T08:20:00.000Z" });
  });

  it("lets the pace push two people with the same slot apart", () => {
    expect(
      estimate([
        { id: "a", dueAt: "2026-12-15T08:00:00.000Z" },
        { id: "b", dueAt: "2026-12-15T08:00:00.000Z" },
      ]),
    ).toEqual({ a: "2026-12-15T08:00:00.000Z", b: "2026-12-15T08:02:00.000Z" });
  });

  it("lets the daily cap win over the morning window", () => {
    // Cap 3: the fourth morning email waits until the first send of the
    // day is 24 hours old, past the recipient's window. It is not moved
    // to another morning: the pace and the cap decide.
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
