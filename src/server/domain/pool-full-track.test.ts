import { describe, expect, it } from "vitest";
import {
  FULL_FROM_BYTES,
  FULL_TRACKS_A_DAY,
  fullTrackAccess,
  PROMISE_VERSION,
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
