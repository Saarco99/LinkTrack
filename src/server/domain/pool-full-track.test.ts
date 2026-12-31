import { describe, expect, it } from "vitest";
import {
  FULL_FROM_BYTES,
  FULL_TRACKS_A_DAY,
  fullTrackAccess,
  nextPiece,
  paceOf,
  PROMISE_VERSION,
  shortBudget,
  type Ahead,
} from "./pool-full-track";

const now = new Date("2026-12-31T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const mara = {
  signedUpAt: new Date(now.getTime() - DAY),
  promiseVersion: PROMISE_VERSION,
  fullTracksToday: 0,
};

describe("who may hear full tracks", () => {
  it("is everybody who agreed, from the second day on", () => {
    expect(fullTrackAccess(mara, now)).toEqual({ state: "open" });
    for (const promiseVersion of [null, PROMISE_VERSION - 1]) {
      expect(fullTrackAccess({ ...mara, promiseVersion }, now)).toEqual({ state: "promise" });
    }
    const signedUpAt = new Date(now.getTime() - DAY + 1000);
    expect(fullTrackAccess({ ...mara, signedUpAt, promiseVersion: null }, now)).toEqual({
      state: "new_account",
      until: new Date(now.getTime() + 1000),
    });
  });

  it("ends for the day after many different tracks, and begins again at midnight UTC", () => {
    const heard = (fullTracksToday: number) => fullTrackAccess({ ...mara, fullTracksToday }, now);
    expect(heard(FULL_TRACKS_A_DAY - 1)).toEqual({ state: "open" });
    expect(heard(FULL_TRACKS_A_DAY)).toEqual({
      state: "used_up",
      until: new Date("2027-01-01T00:00:00Z"),
    });
  });

  it("does not count the 45 seconds that come out of a full file", () => {
    expect(FULL_FROM_BYTES).toBeGreaterThan(45 * 40_000);
  });
});

describe("the pace of a full track", () => {
  /** Six minutes at 320 kbit/s. */
  const SIZE = 360 * 40_000;
  const pace = paceOf(SIZE, 360_000);
  const PIECE = 64 * 1024;

  /** Seconds until this much arrived, for somebody who takes it as fast as it comes. */
  const secondsFor = (bytes: number) => {
    let ahead: Ahead | undefined;
    let clock = 0;
    for (let sent = 0; sent < bytes; sent += PIECE) {
      const next = nextPiece(ahead, PIECE, pace, clock);
      ahead = next.ahead;
      clock += next.waitMs;
    }
    return clock / 1000;
  };

  it("gives a minute at once and the rest twice as fast as it plays", () => {
    expect(secondsFor(58 * 40_000)).toBe(0);
    expect(secondsFor(SIZE)).toBeGreaterThan(145);
    expect(secondsFor(SIZE)).toBeLessThan(155);
  });

  it("is always ahead of somebody who only listens", () => {
    for (const seconds of [90, 180, 360]) {
      expect(secondsFor(seconds * 40_000)).toBeLessThan(seconds / 1.9);
    }
  });

  it("gives room for a jump again after some listening", () => {
    const { ahead } = nextPiece(undefined, pace.atOnce, pace, 0);
    expect(nextPiece(ahead, PIECE, pace, 0).waitMs).toBeGreaterThan(0);
    expect(nextPiece(ahead, 20 * 40_000, pace, 10_000).waitMs).toBe(0);
  });

  it("never crawls when the length of a file is wrong", () => {
    expect(paceOf(1000, 360_000)).toEqual({ bytesPerSecond: 32_000, atOnce: 960_000 });
    // Nor does it run away.
    expect(paceOf(SIZE, 1000)).toEqual(pace);
  });

  it("takes a file without a length for one of 320 kbit/s", () => {
    for (const unknown of [paceOf(SIZE, 0), paceOf(SIZE, null), paceOf(Number.NaN, 1000)]) {
      expect(unknown).toEqual(pace);
    }
  });

  it("leaves about a minute for a short without a file, whatever the file is", () => {
    expect(shortBudget(pace)).toBe(60 * 40_000);
    expect(shortBudget(paceOf(360 * 16_000, 360_000))).toBe(60 * 16_000);
  });
});
