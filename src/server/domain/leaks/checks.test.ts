import { describe, expect, it } from "vitest";
import {
  HEARTBEAT_SECONDS,
  KEEP_RESULT_MS,
  MAX_RUN_SECONDS,
  MAX_WAIT_MS,
  REFUSED,
  checkOfJob,
  type LeakJob,
} from "./checks";

const now = new Date("2026-12-23T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const job = (overrides: Partial<LeakJob>): LeakJob => ({
  id: "4f9c1a52-8f1e-4c8e-9d1b-2a3b4c5d6e7f",
  state: "created",
  fileName: "found-online.wav",
  uploaded: true,
  output: null,
  createdOn: ago(MINUTE),
  startAfter: ago(MINUTE),
  startedOn: null,
  heartbeatOn: null,
  completedOn: null,
  ...overrides,
});

const match = {
  trackId: "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b",
  trackTitle: "Night Drive",
  trackVersion: null,
  recipientName: "Avery Quinn",
  contactId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  firstDownloadedAt: "2026-12-20T09:30:00.000Z",
  fromCatalog: false,
};

describe("checkOfJob", () => {
  it("is checking while the check waits for the worker or runs", () => {
    expect(checkOfJob(job({}), now)).toEqual({
      check: { id: job({}).id, fileName: "found-online.wav", state: "checking" },
      lost: null,
    });
    const running = job({ state: "active", startedOn: ago(MINUTE), heartbeatOn: ago(SECOND) });
    expect(checkOfJob(running, now)?.check.state).toBe("checking");
  });

  it("gives the worker's answer", () => {
    const done = job({
      state: "completed",
      completedOn: ago(MINUTE),
      output: { state: "done", matches: [match] },
    });
    expect(checkOfJob(done, now)?.check).toMatchObject({ state: "done", matches: [match] });
    const unreadable = job({
      state: "completed",
      completedOn: ago(MINUTE),
      output: { state: "failed", error: "unreadable" },
    });
    expect(checkOfJob(unreadable, now)?.check).toMatchObject({
      state: "failed",
      error: "unreadable",
    });
  });

  it("is busy once no worker took the check in time", () => {
    const waited = job({
      createdOn: ago(MAX_WAIT_MS + 5 * MINUTE),
      startAfter: ago(MAX_WAIT_MS + SECOND),
    });
    expect(checkOfJob(waited, now)).toMatchObject({
      check: { state: "failed", error: "busy" },
      lost: { state: "failed", error: "busy" },
    });
  });

  it("counts the wait from when the file had arrived, not from when it was announced", () => {
    // A slow upload of 25 minutes, then a minute in the queue.
    const slow = job({ createdOn: ago(26 * MINUTE), startAfter: ago(MINUTE) });
    expect(checkOfJob(slow, now)).toMatchObject({ check: { state: "checking" }, lost: null });
  });

  it("is checking while the file arrives, and interrupted once its upload stopped", () => {
    const arriving = job({
      uploaded: false,
      createdOn: ago(10 * MINUTE),
      startAfter: ago(-MINUTE),
    });
    expect(checkOfJob(arriving, now)).toMatchObject({ check: { state: "checking" }, lost: null });
    // The start comes from the database's clock, this one from the web app's.
    const skewed = job({ uploaded: false, startAfter: ago(HEARTBEAT_SECONDS * SECOND - SECOND) });
    expect(checkOfJob(skewed, now)).toMatchObject({ check: { state: "checking" }, lost: null });
    // The web process that took the file stopped holding its place.
    const stopped = job({ uploaded: false, startAfter: ago(HEARTBEAT_SECONDS * SECOND + SECOND) });
    expect(checkOfJob(stopped, now)).toMatchObject({
      check: { state: "failed", error: "interrupted" },
      lost: { state: "failed", error: "interrupted" },
    });
  });

  it("is no check at all for a file that was refused, though it counts toward the hour", () => {
    const refused = job({ state: "completed", completedOn: ago(MINUTE), output: REFUSED });
    expect(checkOfJob(refused, now)).toBeNull();
  });

  it("is interrupted when the worker that had it stopped answering", () => {
    const silent = job({
      state: "active",
      startedOn: ago(5 * MINUTE),
      heartbeatOn: ago(3 * HEARTBEAT_SECONDS * SECOND + SECOND),
    });
    expect(checkOfJob(silent, now)).toMatchObject({
      check: { state: "failed", error: "interrupted" },
      lost: { state: "failed", error: "interrupted" },
    });
  });

  it("took too long when it ran past its time, as the worker would have said", () => {
    const tooLong = job({
      state: "active",
      startedOn: ago(MAX_RUN_SECONDS * SECOND + SECOND),
      heartbeatOn: ago(SECOND),
    });
    expect(checkOfJob(tooLong, now)).toMatchObject({
      check: { state: "failed", error: "took_too_long" },
      lost: { state: "failed", error: "took_too_long" },
    });
    // The queue stopped it for running out of time.
    const expired = job({
      state: "failed",
      startedOn: ago(MAX_RUN_SECONDS * SECOND + MINUTE),
      completedOn: ago(MINUTE),
      output: { message: "job timed out" },
    });
    expect(checkOfJob(expired, now)?.check).toMatchObject({ error: "took_too_long" });
  });

  it("is interrupted when the queue gave the check up or its answer cannot be read", () => {
    for (const state of ["failed", "cancelled"] as const) {
      const given = job({ state, completedOn: ago(MINUTE), output: { message: "timeout" } });
      expect(checkOfJob(given, now)).toMatchObject({
        check: { state: "failed", error: "interrupted" },
        lost: null,
      });
    }
    const garbled = job({ state: "completed", completedOn: ago(MINUTE), output: { matches: 3 } });
    expect(checkOfJob(garbled, now)?.check).toMatchObject({ error: "interrupted" });
  });

  it("forgets a result an hour after the check ended", () => {
    const old = job({
      state: "completed",
      completedOn: ago(KEEP_RESULT_MS + SECOND),
      output: { state: "done", matches: [match] },
    });
    expect(checkOfJob(old, now)).toBeNull();
    const given = job({ state: "failed", completedOn: ago(KEEP_RESULT_MS + SECOND) });
    expect(checkOfJob(given, now)).toBeNull();
  });
});
