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
    expect(beaconSchema.safeParse({ ...beacon, heard: [[0, 1000, 1]] }).success).toBe(true);
    expect(beaconSchema.safeParse({ ...beacon, heard: [[0, 1000, 3]] }).success).toBe(false);
    expect(beaconSchema.safeParse({ ...beacon, heard: [[0, 1000]] }).success).toBe(false);
    const track = "0b8f0a3e-6d55-4c7e-9a43-6f2d1b0c9e11";
    expect(beaconSchema.safeParse({ ...beacon, track }).success).toBe(true);
    expect(beaconSchema.safeParse({ ...beacon, track: "night-drive" }).success).toBe(false);
    expect(
      beaconSchema.safeParse({ ...beacon, heard: Array.from({ length: 33 }, () => [0, 1, 1]) })
        .success,
    ).toBe(false);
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

  it("starts a session on a press on the SoundCloud link from a visible tab", () => {
    expect(
      planBeacon({ visible: true, events: ["soundcloud_open"], listenedMs: 0 }, first),
    ).toEqual({
      accepted: true,
      createSession: true,
      newEvents: ["soundcloud_open"],
      listenedMs: 0,
      listenedDeltaMs: 0,
    });
    expect(
      planBeacon({ visible: false, events: ["soundcloud_open"], listenedMs: 0 }, first),
    ).toEqual({ accepted: false });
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
      { visible: true, events: ["progress_25", "play_start"], listenedMs: 6000 },
      context(),
    );
    expect(plan).toMatchObject({ newEvents: ["play_start", "progress_25"] });
  });
});

describe("planBeacon: what counts as a play", () => {
  const start = (listenedMs: number, overrides: Partial<BeaconContext> = {}) =>
    planBeacon({ visible: true, events: ["play_start"], listenedMs }, context(overrides));

  it("records a play only after more than five seconds of listening", () => {
    expect(start(0)).toMatchObject({ accepted: true, newEvents: [], listenedMs: 0 });
    expect(start(4999)).toMatchObject({ newEvents: [], listenedMs: 4999 });
    expect(start(5000)).toMatchObject({ newEvents: [], listenedMs: 5000 });
    expect(start(5001)).toMatchObject({ newEvents: ["play_start"], listenedMs: 5001 });
  });

  it("counts the visit's accepted time, not what the page claims", () => {
    // Twenty seconds claimed two seconds after the page rendered: refused.
    expect(start(20_000, { now: at(2) })).toMatchObject({ newEvents: [], listenedMs: 0 });
  });

  it("adds up the time listened in earlier beacons of the visit", () => {
    expect(start(5500, { sessionListenedMs: 3000 })).toMatchObject({
      newEvents: ["play_start"],
      listenedDeltaMs: 2500,
    });
  });

  it("drops depth that comes before the play counts", () => {
    const plan = planBeacon(
      { visible: true, events: ["play_start", "progress_25"], listenedMs: 4000 },
      context({ trackDurationMs: 12_000 }),
    );
    expect(plan).toMatchObject({ newEvents: [], listenedMs: 4000 });
  });
});

describe("planBeacon: listen depth", () => {
  const playing = new Set<ListenMilestone>(["page_view", "play_start"]);
  const allDepth: ListenMilestone[] = ["progress_25", "progress_50", "progress_75", "complete"];
  const known = (overrides: Partial<BeaconContext> = {}) =>
    context({ recorded: playing, now: at(3600), trackDurationMs: 200_000, ...overrides });

  it("drops depth that a seek to the end claims without listening", () => {
    const plan = planBeacon({ visible: true, events: allDepth, listenedMs: 8000 }, known());
    expect(plan).toMatchObject({ newEvents: [], listenedMs: 8000 });
  });

  it("keeps the milestones the listened time supports", () => {
    expect(
      planBeacon({ visible: true, events: allDepth, listenedMs: 100_000 }, known()),
    ).toMatchObject({ newEvents: ["progress_25", "progress_50"] });
    expect(
      planBeacon({ visible: true, events: allDepth, listenedMs: 180_000 }, known()),
    ).toMatchObject({ newEvents: allDepth });
  });

  it("allows a small difference between the page's and the stored length", () => {
    // 87 % heard of the stored length: within 2 % of the 90 % threshold.
    expect(
      planBeacon({ visible: true, events: ["complete"], listenedMs: 176_000 }, known()),
    ).toMatchObject({ newEvents: ["complete"] });
    expect(
      planBeacon({ visible: true, events: ["complete"], listenedMs: 175_000 }, known()),
    ).toMatchObject({ newEvents: [] });
  });

  it("checks depth against the session's accepted time, not the claimed time", () => {
    // More listening than the minute since the page rendered: refused.
    const plan = planBeacon(
      { visible: true, events: allDepth, listenedMs: 190_000 },
      known({ now: at(60), sessionListenedMs: 55_000 }),
    );
    expect(plan).toMatchObject({ newEvents: ["progress_25"], listenedMs: 55_000 });
  });

  it("takes the page's milestones as they come when the length is unknown", () => {
    const plan = planBeacon(
      { visible: true, events: allDepth, listenedMs: 8000 },
      known({ trackDurationMs: null }),
    );
    expect(plan).toMatchObject({ newEvents: allDepth });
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

  it("makes the tracks of a release share the visit's time", () => {
    const beacon = { visible: true, events: [], listenedMs: 40_000 };
    const played = new Set<ListenMilestone>(["page_view", "play_start"]);
    const plan = (otherListenedMs: number) =>
      planBeacon(beacon, context({ recorded: played, otherListenedMs, now: at(60) }));
    expect(plan(25_000)).toMatchObject({ listenedMs: 40_000 });
    expect(plan(25_001)).toMatchObject({ listenedMs: 0 });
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

describe("planBeacon: the SoundCloud link", () => {
  it("records a press once per session", () => {
    const plan = planBeacon(
      { visible: true, events: ["soundcloud_open"], listenedMs: 0 },
      context({ recorded: new Set(["page_view", "soundcloud_open"]) }),
    );
    expect(plan).toMatchObject({ accepted: true, newEvents: [] });
  });

  it("never turns a press into a play, listened time or depth", () => {
    const plan = planBeacon(
      {
        visible: true,
        events: ["soundcloud_open", "progress_25", "complete"],
        listenedMs: 50_000,
      },
      context({ recorded: new Set(), sessionExists: false, now: at(60), trackDurationMs: 60_000 }),
    );
    expect(plan).toEqual({
      accepted: true,
      createSession: true,
      newEvents: ["soundcloud_open"],
      listenedMs: 0,
      listenedDeltaMs: 0,
    });
    expect(depthPercent(["soundcloud_open"])).toBe(0);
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
