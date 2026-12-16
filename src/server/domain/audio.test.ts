import { describe, expect, it } from "vitest";
import {
  audioLimits,
  barHeights,
  computePeaks,
  formatPlayTime,
  LEGACY_WAVEFORM_PEAK_COUNT,
  sniffAudioFormat,
  waveformSchema,
} from "./audio";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string" ? [...value].map((char) => char.charCodeAt(0)) : [value],
    ),
  );

describe("sniffAudioFormat", () => {
  it("recognises WAV and MP3 by their first bytes", () => {
    expect(sniffAudioFormat(bytes("RIFF", 0, 0, 0, 0, "WAVE"))).toBe("wav");
    expect(sniffAudioFormat(bytes("ID3", 4, 0))).toBe("mp3");
    expect(sniffAudioFormat(bytes(0xff, 0xfb, 0x90))).toBe("mp3");
  });

  it("refuses anything else, whatever its name", () => {
    expect(sniffAudioFormat(bytes("RIFF", 0, 0, 0, 0, "AVI "))).toBeNull();
    expect(sniffAudioFormat(bytes("%PDF-1.7"))).toBeNull();
    expect(sniffAudioFormat(bytes(0xff, 0xf1))).toBeNull(); // AAC (ADTS), not MP3
    expect(sniffAudioFormat(new Uint8Array())).toBeNull();
  });
});

describe("computePeaks", () => {
  it("takes the loudest sample per slice across channels, scaled to 1", () => {
    const left = new Float32Array([0.1, -0.2, 0.05, 0.4]);
    const right = new Float32Array([0, 0.3, -0.8, 0]);
    expect(computePeaks([left, right], 2)).toEqual([0.375, 1]);
  });

  it("handles silence and empty audio", () => {
    expect(computePeaks([new Float32Array(10)], 4)).toEqual([0, 0, 0, 0]);
    expect(computePeaks([], 3)).toEqual([0, 0, 0]);
  });
});

describe("waveformSchema", () => {
  it("accepts current and legacy resolutions while validating peak values", () => {
    const peaks = new Array<number>(audioLimits.peaks).fill(0.5);
    expect(waveformSchema.safeParse({ peaks, durationMs: 180_000 }).success).toBe(true);
    const legacyPeaks = new Array<number>(LEGACY_WAVEFORM_PEAK_COUNT).fill(0.5);
    expect(waveformSchema.safeParse({ peaks: legacyPeaks, durationMs: 180_000 }).success).toBe(
      true,
    );
    expect(waveformSchema.safeParse({ peaks: peaks.slice(1), durationMs: 1 }).success).toBe(false);
    expect(waveformSchema.safeParse({ peaks: [...peaks.slice(1), 2], durationMs: 1 }).success).toBe(
      false,
    );
  });
});

describe("formatPlayTime", () => {
  it("writes minutes and seconds, and hours past an hour", () => {
    expect(formatPlayTime(0)).toBe("0:00");
    expect(formatPlayTime(187_400)).toBe("3:07");
    expect(formatPlayTime(3_727_000)).toBe("1:02:07");
  });
});

describe("barHeights", () => {
  it("keeps the loudest peak of each bar and boosts quiet details", () => {
    expect(barHeights([0.1, 0.9, 0.3, 0.2], 2)[0]).toBeCloseTo(Math.sqrt(0.9));
    expect(barHeights([0.1, 0.9, 0.3, 0.2], 2)[1]).toBeCloseTo(Math.sqrt(0.3));
    expect(barHeights([0.04, 0.25, 1], 3)).toEqual([0.2, 0.5, 1]);
    expect(barHeights([0.5, 1], 4)).toEqual([Math.sqrt(0.5), Math.sqrt(0.5), 1, 1]);
  });

  it("never draws an invisible bar, and draws a flat line without peaks", () => {
    expect(barHeights([0, 0], 2)).toEqual([0.04, 0.04]);
    expect(barHeights(null, 3)).toEqual([0.12, 0.12, 0.12]);
    expect(barHeights([1], 0)).toEqual([]);
  });
});
