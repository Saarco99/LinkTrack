import { describe, expect, it } from "vitest";
import {
  beaconSchema,
  depthPercent,
  planBeacon,
  type BeaconContext,
  type ListenMilestone,
} from "./beacon";

const issuedAt = new Date("2026-12-15T12:00:00Z");
const at = (seconds: number) => new Date(issuedAt.getTime() + seconds * 1000);

function context(overrides: Partial<BeaconContext> = {}): BeaconContext {
  return {
    sessionExists: true,
    recorded: new Set<ListenMilestone>(["page_view"]),
    sessionListenedMs: 0,
    issuedAt,
    now: at(60),
    trackDurationMs: null,
    ...overrides,
  };
}

describe("beaconSchema", () => {
  it("accepts a well-formed beacon and nothing extra", () => {
    const beacon = { sid: "x", visible: true, events: ["page_view"], listenedMs: 0 };
    expect(beaconSchema.safeParse(beacon).success).toBe(true);
    expect(beaconSchema.safeParse({ ...beacon, ip: "1.2.3.4" }).success).toBe(false);
    expect(beaconSchema.safeParse({ ...beacon, events: ["reply"] }).success).toBe(false);
    expect(beaconSchema.safeParse({ ...beacon, listenedMs: -1 }).success).toBe(false);
    expect(beaconSchema.safeParse({ ...beacon, listenedMs: 1.5 }).success).toBe(false);
  });
});

describe("planBeacon: sessions", () => {
  const first = context({ sessionExists: false, recorded: new Set(), now: at(1) });

  it("starts a session on a page view from a visible tab", () => {
    expect(planBeacon({ visible: true, events: ["page_view"], listenedMs: 0 }, first)).toEqual({
      accepted: true,
      createSession: true,
      newEvents: ["page_view"],
      listenedMs: 0,
      listenedDeltaMs: 0,
    });
  });

  it("starts no session from a hidden tab or without a page view", () => {
    expect(planBeacon({ visible: false, events: ["page_view"], listenedMs: 0 }, first)).toEqual({
      accepted: false,
    });
    expect(planBeacon({ visible: true, events: ["play_start"], listenedMs: 0 }, first)).toEqual({
      accepted: false,
    });
  });

  it("keeps recording into an existing session after the tab was hidden", () => {
    const plan = planBeacon(
      { visible: false, events: [], listenedMs: 30_000 },
      context({
        recorded: new Set(["page_view", "play_start"]),
      }),
    );
    expect(plan).toMatchObject({ accepted: true, createSession: false, listenedMs: 30_000 });
  });
});

describe("planBeacon: milestones", () => {
  it("records each milestone once per session", () => {
    const plan = planBeacon(
      {
        visible: true,
        events: ["page_view", "play_start", "play_start", "progress_25"],
        listenedMs: 0,
      },
      context({ recorded: new Set(["page_view", "play_start"]) }),
    );
    expect(plan).toMatchObject({ newEvents: ["progress_25"] });
  });

  it("drops progress and completion that never had a play start", () => {
    const plan = planBeacon(
      { visible: true, events: ["progress_25", "progress_50", "complete"], listenedMs: 0 },
      context(),
    );
    expect(plan).toMatchObject({ accepted: true, newEvents: [] });
  });

  it("accepts progress in the same beacon as its play start, in canonical order", () => {
    const plan = planBeacon(
      { visible: true, events: ["progress_25", "play_start"], listenedMs: 0 },
      context(),
    );
    expect(plan).toMatchObject({ newEvents: ["play_start", "progress_25"] });
  });
});

describe("planBeacon: listened time", () => {
  const playing = new Set<ListenMilestone>(["page_view", "play_start"]);

  it("only goes up", () => {
    const ctx = context({ recorded: playing, sessionListenedMs: 40_000 });
    expect(planBeacon({ visible: true, events: [], listenedMs: 45_000 }, ctx)).toMatchObject({
      listenedMs: 45_000,
      listenedDeltaMs: 5000,
    });
    expect(planBeacon({ visible: true, events: [], listenedMs: 10_000 }, ctx)).toMatchObject({
      listenedMs: 40_000,
      listenedDeltaMs: 0,
    });
  });

  it("refuses more listening than the wall-clock time since the page rendered", () => {
    const ctx = context({ recorded: playing, now: at(60) });
    expect(planBeacon({ visible: true, events: [], listenedMs: 65_000 }, ctx)).toMatchObject({
      listenedMs: 65_000,
    });
    expect(planBeacon({ visible: true, events: [], listenedMs: 65_001 }, ctx)).toMatchObject({
      accepted: true,
      listenedMs: 0,
      listenedDeltaMs: 0,
    });
  });

  it("ignores listened time without a play start", () => {
    expect(planBeacon({ visible: true, events: [], listenedMs: 20_000 }, context())).toMatchObject({
      listenedMs: 0,
    });
  });

  it("caps a session at the track's length plus 10 %", () => {
    const ctx = context({ recorded: playing, now: at(3600), trackDurationMs: 300_000 });
    expect(planBeacon({ visible: true, events: [], listenedMs: 900_000 }, ctx)).toMatchObject({
      listenedMs: 330_000,
    });
  });
});

describe("depthPercent", () => {
  it("is the furthest milestone reached", () => {
    expect(depthPercent([])).toBe(0);
    expect(depthPercent(["page_view", "play_start"])).toBe(0);
    expect(depthPercent(["progress_25"])).toBe(25);
    expect(depthPercent(["progress_25", "progress_75"])).toBe(75);
    expect(depthPercent(["progress_50", "complete"])).toBe(100);
  });
});
