import { describe, expect, it } from "vitest";
import { createLevelMeter } from "./levels";
import { frameBytes, type PcmFormat } from "./wav";

const FORMAT: PcmFormat = { sampleRate: 44_100, channels: 2, bits: 16, float: false };

/** A sine in both channels, from `level` of full scale. */
function tone(hz: number, seconds: number, level = 0.5, format = FORMAT): Buffer {
  const size = frameBytes(format);
  const sound = Buffer.alloc(Math.round(seconds * format.sampleRate) * size);
  for (let offset = 0; offset < sound.length; offset += size) {
    const value = level * Math.sin((2 * Math.PI * hz * (offset / size)) / format.sampleRate);
    for (let channel = 0; channel < format.channels; channel += 1) {
      const at = offset + (channel * format.bits) / 8;
      sound.writeIntLE(Math.round(value * (2 ** (format.bits - 1) - 1)), at, format.bits / 8);
    }
  }
  return sound;
}
const db = (power = 0) => 10 * Math.log10(power);

function measure(sound: Buffer, format = FORMAT, chunk = sound.length) {
  const meter = createLevelMeter(format);
  for (let at = 0; at < sound.length; at += chunk) meter.push(sound.subarray(at, at + chunk));
  return meter.finish();
}

describe("createLevelMeter", () => {
  it("measures 20 slices a second and counts the frames", () => {
    const levels = measure(tone(1000, 2));
    expect(levels.loudness).toHaveLength(40);
    expect(levels.frames).toBe(88_200);
    // A sine at half of full scale: -6 dB, and 3 dB less as an average.
    expect(db(levels.loudness[20])).toBeCloseTo(-9.03, 1);
  });

  it.each([
    { hz: 2000, what: "a lead", loss: [-1, 0.5] },
    { hz: 55, what: "a sub-bass", loss: [-120, -60] },
    { hz: 12_000, what: "a hi-hat", loss: [-60, -25] },
  ])("hears $what at $hz Hz in the midrange only as far as it is there", ({ hz, loss }) => {
    const levels = measure(tone(hz, 1));
    const lost = db(levels.midrange[10]) - db(levels.loudness[10]);
    expect(lost).toBeGreaterThan(loss[0] ?? 0);
    expect(lost).toBeLessThan(loss[1] ?? 0);
  });

  it("gives the same answer however the sound is cut up, at any depth and rate", () => {
    const format: PcmFormat = { sampleRate: 48_000, channels: 1, bits: 24, float: false };
    const sound = tone(1500, 1, 0.25, format);
    const whole = measure(sound, format);
    const cut = measure(sound, format, 1001);
    expect(cut.frames).toBe(whole.frames);
    for (const kind of ["loudness", "midrange"] as const) {
      expect(cut[kind]).toHaveLength(20);
      for (const [slice, power] of cut[kind].entries()) {
        expect(power).toBeCloseTo(whole[kind][slice] ?? -1, 10);
      }
    }
  });

  it("works for a file too slow to hold the whole midrange", () => {
    const format: PcmFormat = { sampleRate: 8000, channels: 1, bits: 16, float: false };
    const levels = measure(tone(1500, 1, 0.5, format), format);
    expect(db(levels.midrange[10])).toBeGreaterThan(-12);
  });
});
