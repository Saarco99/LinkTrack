import { describe, expect, it } from "vitest";
import { LISTEN_MILESTONES } from "@/server/domain/listening/beacon";
import { ListenTracker, type ListenMilestone } from "./listen-tracker";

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
    const batch = tracker.takeBatch(true);
    expect(batch).toEqual({
      sid: "sid",
      visible: true,
      events: ["page_view", "play_start"],
      listenedMs: 0,
    });
    // Not confirmed (the request failed): the next batch carries them again.
    expect(tracker.takeBatch(true)?.events).toEqual(["page_view", "play_start"]);
    if (batch) tracker.confirm(batch);
    expect(tracker.takeBatch(true)).toBeNull();
    tracker.pageVisible();
    expect(tracker.takeBatch(true)).toBeNull();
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
    expect(tracker.takeBatch(true)).toMatchObject({ events: [], listenedMs: 6000 });
  });
});
