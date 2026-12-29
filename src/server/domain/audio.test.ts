import { describe, expect, it } from "vitest";
import {
  audioLimits,
  barHeights,
  compactPeaks,
  computeLevels,
  formatPlayTime,
  isLegacyWaveform,
  LEGACY_WAVEFORM_PEAK_COUNTS,
  sniffAudioFormat,
} from "./audio";
import { waveformSchema } from "./waveform";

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

  it("recognises FLAC and both kinds of AIFF by their first bytes", () => {
    expect(sniffAudioFormat(bytes("fLaC", 0, 0, 0, 34))).toBe("flac");
    expect(sniffAudioFormat(bytes("FORM", 0, 0, 0, 0, "AIFF"))).toBe("aiff");
    expect(sniffAudioFormat(bytes("FORM", 0, 0, 0, 0, "AIFC"))).toBe("aiff");
  });

  it("refuses anything else, whatever its name", () => {
    expect(sniffAudioFormat(bytes("FORM", 0, 0, 0, 0, "ILBM"))).toBeNull();
    expect(sniffAudioFormat(bytes("FORM", 0, 0, 0, 0, "AI"))).toBeNull();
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
      expect(level).toBeLessThan(0.9);
    }
  });

  it("puts loudness on a decibel scale across channels", () => {
    // Slice two is half as loud (−6 dB): a quarter of the 24 dB range below the top.
    const left = new Float32Array([0.5, -0.5, 0.25, -0.25]);
    const right = new Float32Array([0.5, -0.5, 0.25, -0.25]);
    const levels = computeLevels([left, right], 2);
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBeCloseTo(1 - 6.02 / 24, 2);
  });

  it("floors anything 24 dB below the loudest slice, and handles silence", () => {
    expect(computeLevels([new Float32Array([1, -1, 0.01, -0.01])], 2)).toEqual([1, 0]);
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
  const levels = (values: number[]) =>
    Array.from({ length: audioLimits.peaks }, (_, index) => values[index % values.length] ?? 0);

  it("draws the loudest parts at full height", () => {
    const heights = barHeights(levels([1]), 10);
    for (const height of heights) expect(height).toBeCloseTo(1);
  });

  it("magnifies a dip against its neighbours, so phrases show as curves", () => {
    const values = new Array<number>(audioLimits.peaks).fill(0.9);
    // One bar's share drops a little: on screen it drops a lot more.
    for (let index = 1000; index < 1200; index += 1) values[index] = 0.8;
    const heights = barHeights(values, 10);
    const dip = heights[5] ?? 0;
    const around = heights[1] ?? 0;
    expect(around - dip).toBeGreaterThan((0.9 - 0.8) * 0.84 * 2);
    expect(dip).toBeGreaterThanOrEqual(0.08);
  });

  it("draws a loud master tall, with its quieter sections clearly lower", () => {
    // Levels of a real club master: most of the track sits within 8 dB of its loudest part.
    const heights = barHeights(levels([0.66]), 10).concat(barHeights(levels([0.88]), 10));
    expect(heights[5]).toBeLessThan(0.7);
    expect(heights[15]).toBeGreaterThan(0.8);
    expect(heights[15]).toBeLessThan(0.95);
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

describe("compactPeaks", () => {
  it("draws the same small waveform from half the values", () => {
    const peaks = Array.from(
      { length: audioLimits.peaks },
      (_, index) => 0.6 + 0.3 * Math.sin(index / 90) + 0.05 * Math.sin(index * 7),
    );
    const compact = compactPeaks(peaks);
    expect(compact).toHaveLength(1000);
    // A phone's width and the widest one.
    for (const bars of [120, 472]) {
      const small = barHeights(compact, bars);
      const apart = barHeights(peaks, bars).map((bar, i) => Math.abs(bar - (small[i] ?? 0)));
      // A compact waveform is 14 dots high.
      expect(Math.max(...apart)).toBeLessThan(2 / 14);
      expect(apart.reduce((sum, value) => sum + value, 0) / bars).toBeLessThan(0.5 / 14);
    }
  });

  it("leaves an older waveform and a missing one as they are", () => {
    for (const count of LEGACY_WAVEFORM_PEAK_COUNTS) {
      const older = new Array<number>(count).fill(0.5);
      expect(compactPeaks(older)).toBe(older);
    }
    expect(compactPeaks(null)).toBeNull();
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
