import { describe, expect, it } from "vitest";
import { aiffFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { aiffLevels } from "./aiff";
import { audioLimits } from "./audio";
import { waveformSchema } from "./waveform";
import { createWaveformMeter } from "./pcm-levels";
import { wavLevels } from "./wav-levels";

const reader = (file: Uint8Array) => (offset: number, length: number) =>
  Promise.resolve(file.subarray(offset, offset + length));

describe("the waveform of an AIFF", () => {
  it.each([
    [16, 44_100, undefined],
    [24, 96_000, undefined],
    [16, 44_100, "sowt"],
    [24, 44_100, "sowt"],
    [24, 44_100, "in24"],
  ] as const)("is that of the same WAV: %i-bit, %i Hz, %s", async (bits, sampleRate, kind) => {
    const wav = noiseWav(2, { bits, sampleRate, level: (second) => (second < 1 ? 0.2 : 1) });
    const aiff = aiffFrom(wav, kind ? { compression: kind } : {});
    const levels = await aiffLevels(aiff.length, reader(aiff));
    expect(levels).toEqual(await wavLevels(wav.length, reader(wav)));
    expect(levels?.durationMs).toBe(2000);
    expect(waveformSchema.safeParse(levels).success).toBe(true);
  });

  it("is read in small pieces, however large the file", async () => {
    const aiff = aiffFrom(noiseWav(20));
    const asked: number[] = [];
    await aiffLevels(aiff.length, (offset, length) => {
      asked.push(length);
      return reader(aiff)(offset, length);
    });
    expect(Math.max(...asked)).toBeLessThanOrEqual(1024 * 1024);
  });

  it("is missing for a file that cannot be read", async () => {
    const aiff = aiffFrom(noiseWav(1)).subarray(0, 100_000);
    expect(await aiffLevels(aiff.length, reader(aiff))).toBeNull();
  });
});

describe("createWaveformMeter", () => {
  const wav = noiseWav(1, { bits: 24 });
  const sound = new Uint8Array(wav.subarray(44));
  const layout = {
    channels: 2,
    sampleRate: 44_100,
    bits: 24,
    float: false,
    bigEndian: false,
  };

  it.each([1, 5, 4096, 65_537])(
    "does not mind sound that comes %i bytes at a time",
    async (size) => {
      const meter = createWaveformMeter(layout, 44_100);
      for (let at = 0; at < sound.length; at += size) meter?.push(sound.subarray(at, at + size));
      expect(meter?.finish()).toEqual(await wavLevels(wav.length, reader(wav)));
    },
  );

  it("gives nothing when sound is missing, and ignores what comes after it", () => {
    const short = createWaveformMeter(layout, 44_100);
    short?.push(sound.subarray(0, 1000));
    expect(short?.finish()).toBeNull();
    const long = createWaveformMeter(layout, 44_000);
    long?.push(sound);
    expect(long?.finish()?.peaks).toHaveLength(audioLimits.peaks);
  });

  it("refuses sound it cannot read", () => {
    expect(createWaveformMeter({ ...layout, bits: 20 }, 44_100)).toBeNull();
    expect(createWaveformMeter({ ...layout, float: true, bits: 64 }, 44_100)).toBeNull();
    expect(createWaveformMeter(layout, audioLimits.peaks - 1)).toBeNull();
  });
});
