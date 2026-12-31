import { describe, expect, it } from "vitest";
import { audioLimits } from "./audio";
import { CLIP_SECONDS, clipWindow, firstClipStart, lastClipStart } from "./pool-clip";

/** Three minutes that are quiet but for the part between two places, from 0 to 1. */
const loudBetween = (from: number, to: number) =>
  Array.from({ length: audioLimits.peaks }, (_, index) => {
    const at = index / audioLimits.peaks;
    return at >= from && at < to ? 0.9 : 0.2;
  });
const threeMinutes = 180_000;

describe("lastClipStart", () => {
  it("leaves room for the whole part, in full seconds", () => {
    expect(CLIP_SECONDS).toBe(45);
    expect(lastClipStart(threeMinutes)).toBe(135);
    expect(lastClipStart(threeMinutes + 999)).toBe(135);
  });

  it.each([45_000, 44_999, 1000])("is the beginning of a track of %i ms", (durationMs) =>
    expect(lastClipStart(durationMs)).toBe(0),
  );

  it("lets any second through while the length is unknown", () => {
    expect(lastClipStart(null)).toBe(audioLimits.maxDurationMs / 1000);
  });
});

describe("clipWindow", () => {
  it.each([
    [60, threeMinutes, { startSeconds: 60, seconds: 45 }],
    // The file was replaced by a shorter one since.
    [170, threeMinutes, { startSeconds: 135, seconds: 45 }],
    [30, 40_500, { startSeconds: 0, seconds: 40.5 }],
    [60, null, { startSeconds: 60, seconds: 45 }],
  ])("from second %i of %s ms", (start, durationMs, window) =>
    expect(clipWindow(start, durationMs)).toEqual(window),
  );
});

describe("firstClipStart", () => {
  const track = { durationMs: threeMinutes, highlightSeconds: null, peaks: null };

  it("is the track's best moment, or the last start before the end", () => {
    const peaks = loudBetween(0.1, 0.4);
    expect(firstClipStart({ ...track, highlightSeconds: 80, peaks })).toBe(80);
    expect(firstClipStart({ ...track, highlightSeconds: 175, peaks })).toBe(135);
  });

  it("is where the loudest part begins without one", () => {
    // From 90 s to 135 s.
    expect(firstClipStart({ ...track, peaks: loudBetween(0.5, 0.75) })).toBe(90);
  });

  it("is the first of two parts that are as loud", () => {
    const peaks = loudBetween(0.25, 0.5).map((level, index) =>
      index >= audioLimits.peaks * 0.75 ? 0.9 : level,
    );
    expect(firstClipStart({ ...track, peaks })).toBe(45);
  });

  it("is the beginning for a short track, and without a waveform", () => {
    expect(firstClipStart(track)).toBe(0);
    expect(firstClipStart({ ...track, durationMs: 40_000, peaks: loudBetween(0.5, 1) })).toBe(0);
    expect(firstClipStart({ ...track, durationMs: null, peaks: loudBetween(0.5, 1) })).toBe(0);
    expect(firstClipStart({ ...track, peaks: [] })).toBe(0);
  });
});
