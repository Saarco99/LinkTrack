import { describe, expect, it } from "vitest";
import { beaconSchema, LISTEN_MILESTONES } from "@/server/domain/listening/beacon";
import { ListenTracker, PoolTracker, ReleaseTracker, type ListenMilestone } from "./listen-tracker";

const DURATION = 200_000;

/** Plays from `from` to `to` ms, reporting progress every 250 ms like timeupdate. */
function playThrough(tracker: ListenTracker, from: number, to: number, startAt: number): number {
  let now = startAt;
  for (let position = from + 250; position <= to; position += 250) {
    now += 250;
    tracker.progress(position, DURATION, now);
  }
  return now;
}

describe("ListenTracker", () => {
  it("uses exactly the server's event names", () => {
    type ServerMilestone = (typeof LISTEN_MILESTONES)[number];
    const same: [ListenMilestone] extends [ServerMilestone]
      ? [ServerMilestone] extends [ListenMilestone]
        ? true
        : false
      : false = true;
    expect(same).toBe(true);
  });

  it("sends nothing until something happens", () => {
    expect(new ListenTracker("sid").takeBatch(true)).toBeNull();
  });

  it("batches the page view and play start, and resends until confirmed", () => {
    const tracker = new ListenTracker("sid");
    tracker.pageVisible();
    tracker.play(0, 0);
    playThrough(tracker, 0, 6000, 0);
    const batch = tracker.takeBatch(true);
    expect(batch).toEqual({
      sid: "sid",
      visible: true,
      events: ["page_view", "play_start"],
      listenedMs: 6000,
      heard: [[0, 6000, 1]],
      heardLengthMs: DURATION,
    });
    // Not confirmed (the request failed): the next batch carries them again.
    expect(tracker.takeBatch(true)?.events).toEqual(["page_view", "play_start"]);
    if (batch) tracker.confirm(batch);
    expect(tracker.takeBatch(true)).toBeNull();
    tracker.pageVisible();
    expect(tracker.takeBatch(true)).toBeNull();
  });

  it("says that somebody went on to the full track after more than five seconds of it", () => {
    const tracker = new ListenTracker("sid", "track");
    tracker.play(60_000, 0);
    let now = 0;
    const hear = (from: number, to: number, whole: boolean) => {
      for (let position = from + 250; position <= to; position += 250) {
        now += 250;
        tracker.progress(position, 200_000, now, null, whole);
      }
    };
    hear(60_000, 100_000, false);
    hear(100_000, 103_000, true);
    // Back to the short: what is heard of it is not the full track.
    hear(103_000, 113_000, false);
    hear(113_000, 115_000, true);
    expect(tracker.takeBatch(true)).not.toHaveProperty("wentOn");
    hear(115_000, 115_250, true);
    const batch = tracker.takeBatch(true);
    expect(batch?.wentOn).toBe(true);
    expect(beaconSchema.safeParse({ ...batch, track: crypto.randomUUID() }).success).toBe(true);
  });

  it("sends the play start only after more than five seconds heard", () => {
    const tracker = new ListenTracker("sid");
    tracker.pageVisible();
    tracker.play(0, 0);
    expect(tracker.takeBatch(true)?.events).toEqual(["page_view"]);
    let now = playThrough(tracker, 0, 3000, 0);
    tracker.pause();
    // Pressing play again later goes on adding up the time really heard.
    tracker.play(3000, now + 60_000);
    now = playThrough(tracker, 3000, 5000, now + 60_000);
    expect(tracker.takeBatch(true)).toMatchObject({ events: ["page_view"], listenedMs: 5000 });
    playThrough(tracker, 5000, 5250, now);
    expect(tracker.takeBatch(true)).toMatchObject({
      events: ["page_view", "play_start"],
      listenedMs: 5250,
    });
  });

  it("counts played time and crossed milestones", () => {
    const tracker = new ListenTracker("sid");
    tracker.pageVisible();
    tracker.play(0, 0);
    playThrough(tracker, 0, 110_000, 0);
    expect(tracker.takeBatch(true)).toEqual({
      sid: "sid",
      visible: true,
      events: ["page_view", "play_start", "progress_25", "progress_50"],
      listenedMs: 110_000,
      heard: [[0, 110_000, 1]],
      heardLengthMs: DURATION,
    });
  });

  it("does not count skipped audio as listening or depth", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    let now = playThrough(tracker, 0, 10_000, 0);
    // The listener drags the playhead to 90 % without a seek event.
    now += 250;
    tracker.progress(180_000, DURATION, now);
    now = playThrough(tracker, 180_000, 185_000, now);
    const batch = tracker.takeBatch(true);
    expect(batch?.listenedMs).toBe(15_000);
    expect(batch?.events).toEqual(["play_start"]);
  });

  it("gives no depth and no completion for a seek to the end", () => {
    const tracker = new ListenTracker("sid");
    tracker.pageVisible();
    tracker.play(0, 0);
    tracker.seek(192_000, 500);
    const now = playThrough(tracker, 192_000, DURATION, 500);
    tracker.finish();
    expect(now).toBe(8500);
    expect(tracker.takeBatch(true)).toEqual({
      sid: "sid",
      visible: true,
      events: ["page_view", "play_start"],
      listenedMs: 8000,
      heard: [[192_000, 200_000, 1]],
      heardLengthMs: DURATION,
    });
  });

  it("completes once 90 % of the track was really heard", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    const now = playThrough(tracker, 0, 179_750, 0);
    expect(tracker.takeBatch(true)?.events).not.toContain("complete");
    playThrough(tracker, 179_750, 180_000, now);
    expect(tracker.takeBatch(true)?.events).toEqual([
      "play_start",
      "progress_25",
      "progress_50",
      "progress_75",
      "complete",
    ]);
  });

  it("counts a replay as listening time but not as depth", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    let now = playThrough(tracker, 0, 30_000, 0);
    tracker.seek(0, now);
    now = playThrough(tracker, 0, 30_000, now);
    // 60 s of listening, but only the first 30 s (15 %) of the track heard.
    expect(tracker.takeBatch(true)).toMatchObject({ events: ["play_start"], listenedMs: 60_000 });
  });

  it("never reaches the end by hearing the first half twice", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    let now = playThrough(tracker, 0, 100_000, 0);
    tracker.seek(0, now);
    now = playThrough(tracker, 0, 100_000, now);
    const events = tracker.takeBatch(true)?.events ?? [];
    expect(events).toContain("progress_50");
    expect(events).not.toContain("progress_75");
    expect(events).not.toContain("complete");
  });

  it("adds up separate parts heard, each once", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    let now = playThrough(tracker, 0, 50_000, 0);
    tracker.seek(100_000, now);
    now = playThrough(tracker, 100_000, 150_000, now);
    // 50 s + 50 s of a 200 s track: half of it heard.
    expect(tracker.takeBatch(true)?.events).toEqual(["play_start", "progress_25", "progress_50"]);
  });

  it("ignores progress while paused and after a seek", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    tracker.progress(1000, DURATION, 1000);
    tracker.pause();
    tracker.progress(5000, DURATION, 30_000);
    tracker.play(5000, 30_000);
    tracker.seek(100_000, 30_100);
    tracker.progress(100_500, DURATION, 30_600);
    expect(tracker.takeBatch(true)?.listenedMs).toBe(1500);
  });

  it("does not complete just because the player finished", () => {
    const silent = new ListenTracker("sid");
    silent.finish();
    expect(silent.takeBatch(true)).toBeNull();

    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    playThrough(tracker, 0, 6000, 0);
    tracker.finish();
    expect(tracker.takeBatch(false)?.events).toEqual(["play_start"]);
  });

  it("reports only higher listened totals after a confirmation", () => {
    const tracker = new ListenTracker("sid");
    tracker.play(0, 0);
    playThrough(tracker, 0, 5000, 0);
    const batch = tracker.takeBatch(true);
    if (batch) tracker.confirm(batch);
    expect(tracker.takeBatch(true)).toBeNull();
    playThrough(tracker, 5000, 6000, 5000);
    expect(tracker.takeBatch(true)).toMatchObject({ events: ["play_start"], listenedMs: 6000 });
  });

  describe("heard parts, for the heat map", () => {
    it("sends no heard parts before anything played", () => {
      const tracker = new ListenTracker("sid");
      tracker.pageVisible();
      tracker.play(0, 0);
      const batch = tracker.takeBatch(true);
      expect(batch).not.toHaveProperty("heard");
      expect(batch).not.toHaveProperty("heardLengthMs");
    });

    it("marks nothing for a seek without play", () => {
      const tracker = new ListenTracker("sid");
      tracker.pageVisible();
      tracker.seek(60_000, 100);
      tracker.progress(60_500, DURATION, 600);
      expect(tracker.takeBatch(true)).not.toHaveProperty("heard");
    });

    it("leaves out the parts that were skipped", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      let now = playThrough(tracker, 0, 10_000, 0);
      tracker.seek(120_000, now);
      now = playThrough(tracker, 120_000, 130_000, now);
      // A jump without a seek event is skipped too.
      now += 250;
      tracker.progress(170_000, DURATION, now);
      playThrough(tracker, 170_000, 175_000, now);
      expect(tracker.takeBatch(true)?.heard).toEqual([
        [0, 10_000, 1],
        [120_000, 130_000, 1],
        [170_000, 175_000, 1],
      ]);
    });

    it("marks a part heard again after seeking back to it", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      let now = playThrough(tracker, 0, 60_000, 0);
      tracker.seek(40_000, now);
      now = playThrough(tracker, 40_000, 70_000, now);
      expect(tracker.takeBatch(true)?.heard).toEqual([
        [0, 40_000, 1],
        [40_000, 60_000, 2],
        [60_000, 70_000, 1],
      ]);
    });

    it("marks the track heard again when it is played a second time", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      let now = playThrough(tracker, 0, DURATION, 0);
      tracker.finish();
      tracker.play(0, now);
      now = playThrough(tracker, 0, 20_000, now);
      expect(tracker.takeBatch(true)?.heard).toEqual([
        [0, 20_000, 2],
        [20_000, DURATION, 1],
      ]);
    });

    // Browsers give a length like 20013.333 ms, and the server takes whole ones.
    it.each([
      [20_013.333, 20_014],
      [20_001.2, 20_002],
      // The last 0.4 ms are too short to count as heard.
      [20_000.4, 20_000],
    ])("reports a track of %d ms heard to its end", (length, end) => {
      const tracker = new ListenTracker("sid");
      tracker.pageVisible();
      let now = 0;
      const playToTheEnd = () => {
        tracker.play(0, now);
        for (let position = 250; position < length; position += 250) {
          now += 250;
          tracker.progress(position, length, now);
        }
        now += 250;
        tracker.progress(length, length, now);
        tracker.finish();
      };

      playToTheEnd();
      const first = tracker.takeBatch(true);
      expect(first?.heard).toEqual([[0, end, 1]]);
      expect(first?.events).toContain("complete");
      expect(beaconSchema.safeParse(first).error).toBeUndefined();

      playToTheEnd();
      const second = tracker.takeBatch(true);
      expect(second?.heard).toEqual([[0, end, 2]]);
      expect(beaconSchema.safeParse(second).error).toBeUndefined();
    });

    it("sends the uploaded file's own length when the browser only guesses it", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      let now = 0;
      for (let position = 250; position <= 10_000; position += 250) {
        now += 250;
        // An MP3 without a length in it: the browser is half a minute off.
        tracker.progress(position, DURATION + 30_000, now, DURATION);
      }
      const batch = tracker.takeBatch(true);
      expect(batch?.heard).toEqual([[0, 10_000, 1]]);
      expect(batch?.heardLengthMs).toBe(DURATION);
    });

    it("does not count a pause and resume as a replay", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      playThrough(tracker, 0, 10_000, 0);
      // Paused in the middle of a slot, and resumed from there.
      tracker.progress(10_100, DURATION, 10_100);
      tracker.pause();
      tracker.play(10_100, 15_100);
      playThrough(tracker, 10_100, 20_100, 15_100);
      expect(tracker.takeBatch(true)?.heard).toEqual([[0, 20_250, 1]]);
    });

    it("does not count a jump backwards without a seek event as listening, but as a new pass", () => {
      const tracker = new ListenTracker("sid");
      tracker.play(0, 0);
      let now = playThrough(tracker, 0, 30_000, 0);
      now += 250;
      tracker.progress(10_000, DURATION, now);
      playThrough(tracker, 10_000, 20_000, now);
      const batch = tracker.takeBatch(true);
      expect(batch?.listenedMs).toBe(40_000);
      expect(batch?.heard).toEqual([
        [0, 10_000, 1],
        [10_000, 20_000, 2],
        [20_000, 30_000, 1],
      ]);
    });
  });
});

describe("ReleaseTracker", () => {
  it("sends the page view alone, without a track", () => {
    const tracker = new ReleaseTracker("sid");
    expect(tracker.takeBatches(true)).toEqual([]);
    tracker.pageVisible();
    expect(tracker.takeBatches(true)).toEqual([
      { sid: "sid", visible: true, events: ["page_view"], listenedMs: 0 },
    ]);
  });

  it("counts every track on its own, in its own batch", () => {
    const tracker = new ReleaseTracker("sid");
    tracker.pageVisible();
    const [page] = tracker.takeBatches(true);
    if (page) tracker.confirm(page);

    tracker.track("a").play(0, 0);
    const now = playThrough(tracker.track("a"), 0, 60_000, 0);
    tracker.track("a").finish();
    tracker.track("b").play(0, now);
    playThrough(tracker.track("b"), 0, 10_000, now);

    expect(tracker.takeBatches(true)).toEqual([
      {
        sid: "sid",
        visible: true,
        events: ["play_start", "progress_25"],
        listenedMs: 60_000,
        heard: [[0, 60_000, 1]],
        heardLengthMs: DURATION,
        track: "a",
      },
      {
        sid: "sid",
        visible: true,
        events: ["play_start"],
        listenedMs: 10_000,
        heard: [[0, 10_000, 1]],
        heardLengthMs: DURATION,
        track: "b",
      },
    ]);
  });

  it("puts the page view in every batch until one of them arrives", () => {
    const tracker = new ReleaseTracker("sid");
    tracker.pageVisible();
    tracker.track("a").play(0, 0);
    const now = playThrough(tracker.track("a"), 0, 6000, 0);
    tracker.track("a").pause();
    tracker.track("b").play(0, now);
    playThrough(tracker.track("b"), 0, 6000, now);
    const batches = tracker.takeBatches(true);
    expect(batches.map((batch) => [batch.track, batch.events])).toEqual([
      ["a", ["page_view", "play_start"]],
      ["b", ["page_view", "play_start"]],
    ]);
    // Only the second arrived: the first is sent again, without the page view.
    if (batches[1]) tracker.confirm(batches[1]);
    expect(tracker.takeBatches(true).map((batch) => [batch.track, batch.events])).toEqual([
      ["a", ["play_start"]],
    ]);
  });
});

describe("PoolTracker", () => {
  const heardTo = (seconds: number) => {
    const visit = new PoolTracker("sid");
    visit.track("a").play(0, 0);
    playThrough(visit.track("a"), 0, seconds * 1000, 0);
    for (const batch of visit.takeBatches(true)) visit.confirm(batch);
    return visit;
  };

  it("says once that somebody went on to another track, also with nothing else to say", () => {
    const visit = heardTo(10);
    visit.standAt("a");
    expect(visit.takeBatches(true)).toEqual([]);
    visit.standAt("b");
    const [batch] = visit.takeBatches(true);
    expect(batch).toMatchObject({ track: "a", stopped: true, heard: [[0, 10_000, 1]] });
    expect(beaconSchema.safeParse({ ...batch, track: crypto.randomUUID() }).success).toBe(true);
    // It did not arrive, so it goes again.
    expect(visit.takeBatches(true)).toHaveLength(1);
    visit.confirm(batch!);
    visit.standAt(null);
    expect(visit.takeBatches(true)).toEqual([]);
  });

  it("says nothing of a track that was hardly heard", () => {
    const visit = heardTo(4);
    visit.standAt("b");
    expect(visit.takeBatches(true)).toEqual([]);
  });

  it("takes it back when they play it again", () => {
    const visit = heardTo(10);
    visit.standAt("b");
    visit.track("a").play(10_000, 20_000);
    playThrough(visit.track("a"), 10_000, 12_000, 20_000);
    expect(visit.takeBatches(true)[0]).not.toHaveProperty("stopped");
    visit.standAt("b");
    expect(visit.takeBatches(true)[0]).toMatchObject({ stopped: true, listenedMs: 12_000 });
  });

  it("goes on while a locked phone plays, and stops when the page is closed", () => {
    const visit = heardTo(10);
    visit.leave(false);
    expect(visit.takeBatches(false)).toEqual([]);
    visit.leave(true);
    expect(visit.takeBatches(false)).toMatchObject([{ stopped: true }]);
    const paused = heardTo(10);
    paused.track("a").pause();
    paused.leave(false);
    expect(paused.takeBatches(false)).toMatchObject([{ stopped: true }]);
  });
});
