import { describe, expect, it } from "vitest";
import { aiffChunk, aiffForm, aiffFrom } from "@tests/marks/generated-formats";
import { noiseWav, wavOf } from "@tests/marks/generated-sound";
import { readAiffSound } from "./aiff";

const read = (file: Uint8Array) => {
  const asked: number[] = [];
  const result = readAiffSound(file.length, (offset, length) => {
    asked.push(length);
    return Promise.resolve(file.subarray(offset, offset + length));
  });
  return result.then((sound) => ({ sound, asked }));
};
const soundOf = async (file: Uint8Array) => (await read(file)).sound;

const wav = noiseWav(1);

describe("readAiffSound", () => {
  it.each([
    [16, 44_100],
    [16, 96_000],
    [24, 44_100],
    [24, 96_000],
  ] as const)("reads a %i-bit AIFF at %i Hz", async (bits, sampleRate) => {
    const file = aiffFrom(noiseWav(1, { bits, sampleRate }));
    expect(await soundOf(file)).toEqual({
      ok: true,
      layout: { channels: 2, sampleRate, bits, float: false, bigEndian: true },
      start: 54,
      frames: sampleRate,
    });
  });

  it("reads a mono file", async () => {
    const mono = wavOf(Buffer.alloc(2 * 1001), { channels: 1, sampleRate: 48_000, bits: 16 });
    expect(await soundOf(aiffFrom(mono))).toMatchObject({
      ok: true,
      layout: { channels: 1, sampleRate: 48_000 },
      frames: 1001,
    });
  });

  it.each([
    ["NONE", 16, false, true],
    ["twos", 16, false, true],
    ["sowt", 16, false, false],
    ["sowt", 24, false, false],
    ["in24", 24, false, true],
    ["in32", 32, false, true],
    ["fl32", 32, true, true],
    ["FL32", 32, true, true],
  ])("reads AIFF-C of the kind %s with %i bits", async (compression, bits, float, bigEndian) => {
    const source = wavOf(Buffer.alloc((bits / 8) * 2 * 500), {
      channels: 2,
      sampleRate: 44_100,
      bits,
    });
    expect(await soundOf(aiffFrom(source, { compression }))).toMatchObject({
      ok: true,
      layout: { bits, float, bigEndian },
      frames: 500,
    });
  });

  it("finds the sound behind chunks of an odd length and an offset", async () => {
    const name = aiffChunk("NAME", Buffer.from("Night"));
    expect(await soundOf(aiffFrom(wav, { before: [name] }))).toMatchObject({
      ok: true,
      start: 54 + 14,
    });
    const plain = aiffFrom(wav);
    const comm = plain.subarray(12, 38);
    const offset = Buffer.alloc(8);
    offset.writeUInt32BE(6);
    const moved = aiffForm("AIFF", [
      comm,
      aiffChunk("SSND", Buffer.concat([offset, Buffer.alloc(6), plain.subarray(54)])),
    ]);
    expect(await soundOf(moved)).toMatchObject({ ok: true, start: 60, frames: 44_100 });
  });

  it.each(["ima4", "ulaw", "alaw", "MAC3", "fl64", "\u0000\u0000\u0000\u0000"])(
    "refuses AIFF-C of the kind %s",
    async (compression) => {
      expect(await soundOf(aiffFrom(wav, { compression }))).toEqual({
        ok: false,
        problem: "unsupported",
      });
    },
  );

  it.each([
    ["more than two channels", { channels: 6 }],
    ["no channels", { channels: 0 }],
    ["8-bit sound", { bits: 8 }],
    ["an impossible depth", { bits: 65_535 }],
    ["no sample rate", { sampleRate: Buffer.alloc(10) }],
    ["an endless sample rate", { sampleRate: Buffer.alloc(10, 0xff) }],
    ["a negative sample rate", { sampleRate: Buffer.from("c00eac44000000000000", "hex") }],
  ])("refuses a file with %s", async (_, options) => {
    expect(await soundOf(aiffFrom(wav, options))).toEqual({ ok: false, problem: "unsupported" });
  });

  it.each([
    ["cut short", aiffFrom(wav).subarray(0, 100_000)],
    ["cut inside its fields", aiffFrom(wav).subarray(0, 30)],
    ["without sound", aiffFrom(wav).subarray(0, 38)],
    ["with only a name", aiffFrom(wav).subarray(0, 12)],
    ["that promises more sound than it holds", aiffFrom(wav, { frames: 0xffffffff })],
    ["with no frames", aiffFrom(wav, { frames: 0 })],
    ["with sound but no fields", aiffForm("AIFF", [aiffChunk("SSND", Buffer.alloc(500))])],
    ["with fields too short", aiffForm("AIFF", [aiffChunk("COMM", Buffer.alloc(4))])],
  ])("calls a file %s damaged", async (_, file) => {
    expect(await soundOf(file)).toEqual({ ok: false, problem: "damaged" });
  });

  it("calls a chunk that runs past the end damaged, without reading it", async () => {
    const file = Buffer.from(aiffFrom(wav));
    file.writeUInt32BE(0xffffffff, 42);
    const { sound, asked } = await read(file);
    expect(sound).toEqual({ ok: false, problem: "damaged" });
    expect(Math.max(...asked)).toBeLessThan(64);
  });

  it("stops looking in a file made of nothing but empty chunks", async () => {
    const file = aiffForm("AIFF", [Buffer.alloc(8 * 100_000)]);
    const { sound, asked } = await read(file);
    expect(sound).toEqual({ ok: false, problem: "damaged" });
    expect(asked.length).toBeLessThan(1000);
  });
});
