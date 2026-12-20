import { describe, expect, it, vi } from "vitest";
import { audioLimits, computeLevels } from "./audio";
import { wavLevels } from "./wav-levels";

const FRAMES = 30_000;

/** Two channels whose loudness rises and falls, at every sample's true value. */
function channels(): Float32Array[] {
  return [0.9, 0.4].map((gain) =>
    Float32Array.from({ length: FRAMES }, (_, index) => {
      const swell = 0.2 + 0.8 * Math.abs(Math.sin(index / 4000));
      return (index % 2 === 0 ? 1 : -1) * gain * swell;
    }),
  );
}

function wav(
  format: "pcm" | "float",
  bits: 16 | 24 | 32,
  options: { extensible?: boolean; frames?: number } = {},
): Uint8Array {
  const [left = new Float32Array(), right = new Float32Array()] = channels();
  const frames = options.frames ?? FRAMES;
  const fmtSize = options.extensible ? 40 : 16;
  const frameBytes = (bits / 8) * 2;
  const tag = format === "pcm" ? 1 : 3;
  // A chunk before the samples, as DAWs write them.
  const extra = Buffer.alloc(8 + 4);
  extra.write("bext", 0);
  extra.writeUInt32LE(4, 4);
  const fmt = Buffer.alloc(8 + fmtSize);
  fmt.write("fmt ", 0);
  fmt.writeUInt32LE(fmtSize, 4);
  fmt.writeUInt16LE(options.extensible ? 0xfffe : tag, 8);
  fmt.writeUInt16LE(2, 10);
  fmt.writeUInt32LE(48_000, 12);
  fmt.writeUInt32LE(48_000 * frameBytes, 16);
  fmt.writeUInt16LE(frameBytes, 20);
  fmt.writeUInt16LE(bits, 22);
  if (options.extensible) fmt.writeUInt16LE(tag, 32);
  const data = Buffer.alloc(8 + frames * frameBytes);
  data.write("data", 0);
  data.writeUInt32LE(frames * frameBytes, 4);
  for (let frame = 0; frame < frames; frame += 1) {
    [left[frame] ?? 0, right[frame] ?? 0].forEach((value, channel) => {
      const offset = 8 + frame * frameBytes + channel * (bits / 8);
      if (format === "float") data.writeFloatLE(value, offset);
      else data.writeIntLE(Math.trunc(value * 2 ** (bits - 1)), offset, bits / 8);
    });
  }
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0);
  riff.writeUInt32LE(4 + extra.length + fmt.length + data.length, 4);
  riff.write("WAVE", 8);
  return Buffer.concat([riff, extra, fmt, data]);
}

const readerOf = (file: Uint8Array) =>
  vi.fn(async (offset: number, length: number) => file.slice(offset, offset + length));

describe("wavLevels", () => {
  const expected = computeLevels(channels(), audioLimits.peaks);

  it.each([
    ["16-bit", wav("pcm", 16)],
    ["24-bit", wav("pcm", 24)],
    ["32-bit", wav("pcm", 32)],
    ["32-bit float", wav("float", 32)],
    ["24-bit, extensible", wav("pcm", 24, { extensible: true })],
  ])("draws a %s WAV like the decoded file", async (_, file) => {
    const levels = await wavLevels(file.length, readerOf(file));
    expect(levels?.durationMs).toBe(625);
    expect(levels?.peaks).toHaveLength(audioLimits.peaks);
    levels?.peaks.forEach((level, index) => expect(level).toBeCloseTo(expected[index] ?? -1, 2));
  });

  it("never asks for more than a small piece of the file", async () => {
    const seconds = 60;
    const header = new Uint8Array(wav("pcm", 16, { frames: 0 }));
    const size = header.length + seconds * 48_000 * 4;
    const view = new DataView(header.buffer);
    view.setUint32(header.length - 4, seconds * 48_000 * 4, true);
    const read = vi.fn(async (offset: number, length: number) => {
      const piece = new Uint8Array(length).fill(1);
      if (offset < header.length) piece.set(header.slice(offset, offset + length));
      return piece;
    });
    expect((await wavLevels(size, read))?.durationMs).toBe(seconds * 1000);
    for (const [, length] of read.mock.calls) expect(length).toBeLessThanOrEqual(1024 * 1024);
  });

  it("leaves everything it does not know to the browser", async () => {
    const good = new Uint8Array(wav("pcm", 16));
    const adpcm = good.slice();
    adpcm[12 + 12 + 8] = 2;
    const cut = good.slice(0, good.length - 1000);
    const short = wav("pcm", 16, { frames: 100 });
    const mp3 = new TextEncoder().encode("ID3 and the rest of an MP3 file");
    for (const file of [adpcm, cut, short, mp3, new Uint8Array()]) {
      expect(await wavLevels(file.length, readerOf(file))).toBeNull();
    }
  });
});
