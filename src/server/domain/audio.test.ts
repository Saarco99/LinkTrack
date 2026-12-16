import { describe, expect, it } from "vitest";
import {
  audioLimits,
  barHeights,
  computeLevels,
  formatPlayTime,
  isLegacyWaveform,
  LEGACY_WAVEFORM_PEAK_COUNTS,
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

/** A loud master: a full-scale square wave whose level dips between "beats". */
function loudBeats(slices: number, samplesPerSlice: number): Float32Array {
  const audio = new Float32Array(slices * samplesPerSlice);
  for (let index = 0; index < audio.length; index += 1) {
    const slice = Math.floor(index / samplesPerSlice);
    // Each sample swings to full scale; only the share of loud samples changes.
    const loud =
      index % samplesPerSlice < (slice % 2 === 0 ? samplesPerSlice : samplesPerSlice / 4);
    audio[index] = (index % 2 === 0 ? 1 : -1) * (loud ? 1 : 0.2);
  }
  return audio;
}

describe("computeLevels", () => {
  it("shows the beat of a track mastered near 0 dB instead of a flat block", () => {
    const levels = computeLevels([loudBeats(8, 100)], 8);
    // Every slice touches full scale, yet loud and quieter slices differ clearly.
    expect(levels.filter((_, index) => index % 2 === 0)).toEqual([1, 1, 1, 1]);
    for (const level of levels.filter((_, index) => index % 2 === 1)) {
      expect(level).toBeLessThan(0.5);
    }
  });

  it("averages energy across channels and keeps the quietest slices visible", () => {
    const left = new Float32Array([0.5, -0.5, 0, 0]);
    const right = new Float32Array([0.5, -0.5, 0.1, -0.1]);
    const levels = computeLevels([left, right], 2);
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBe(0.1);
  });

  it("handles silence and empty audio", () => {
    expect(computeLevels([new Float32Array(10)], 4)).toEqual([0, 0, 0, 0]);
    expect(computeLevels([], 3)).toEqual([0, 0, 0]);
  });
});

describe("waveformSchema", () => {
  it("accepts current and legacy resolutions while validating peak values", () => {
    const peaks = new Array<number>(audioLimits.peaks).fill(0.5);
    expect(waveformSchema.safeParse({ peaks, durationMs: 180_000 }).success).toBe(true);
    for (const count of LEGACY_WAVEFORM_PEAK_COUNTS) {
      const legacyPeaks = new Array<number>(count).fill(0.5);
      expect(waveformSchema.safeParse({ peaks: legacyPeaks, durationMs: 180_000 }).success).toBe(
        true,
      );
    }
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
  const levels = (values: number[]) => {
    const all = new Array<number>(audioLimits.peaks).fill(0);
    values.forEach((value, index) => (all[index] = value));
    return all;
  };

  it("mixes the loudest and the average level of each bar", () => {
    const heights = barHeights(levels([0.2, 1]), audioLimits.peaks / 2);
    expect(heights[0]).toBeCloseTo((1 + 0.6) / 2);
  });

  it("keeps the gentle curve for older peak waveforms", () => {
    expect(barHeights([0.1, 0.9, 0.3, 0.2], 2)[0]).toBeCloseTo(Math.sqrt(0.9));
    expect(barHeights([0.04, 0.25, 1], 3)).toEqual([0.2, 0.5, 1]);
    expect(barHeights([0.5, 1], 4)).toEqual([Math.sqrt(0.5), Math.sqrt(0.5), 1, 1]);
  });

  it("never draws an invisible bar, and draws a flat line without peaks", () => {
    expect(barHeights([0, 0], 2)).toEqual([0.04, 0.04]);
    expect(barHeights(null, 3)).toEqual([0.12, 0.12, 0.12]);
    expect(barHeights([1], 0)).toEqual([]);
  });
});

describe("isLegacyWaveform", () => {
  it("tells loudness levels from older peak waveforms by their length", () => {
    expect(isLegacyWaveform(new Array<number>(audioLimits.peaks).fill(0))).toBe(false);
    for (const count of LEGACY_WAVEFORM_PEAK_COUNTS) {
      expect(isLegacyWaveform(new Array<number>(count).fill(0))).toBe(true);
    }
  });
});
