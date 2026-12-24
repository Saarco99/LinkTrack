import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fadedInto,
  frameBytes,
  PLAIN_HEADER_BYTES,
  plainHeaderFormat,
  plainWav,
  readWavSound,
  sampleAt,
  type PcmFormat,
} from "./wav";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "linktrack-wav-test-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

let files = 0;
async function read(bytes: Buffer) {
  const file = path.join(dir, String((files += 1)));
  await writeFile(file, bytes);
  return readWavSound(file);
}

const CD: PcmFormat = { sampleRate: 44_100, channels: 2, bits: 16, float: false };
const STUDIO: PcmFormat = { sampleRate: 48_000, channels: 2, bits: 24, float: false };
const FLOAT: PcmFormat = { sampleRate: 96_000, channels: 1, bits: 32, float: true };

describe("readWavSound", () => {
  it.each([CD, STUDIO, FLOAT])("reads $bits-bit sound at $sampleRate Hz", async (format) => {
    const sound = Buffer.alloc(frameBytes(format) * 10, 7);
    expect(await read(plainWav(sound, format))).toEqual({
      ...format,
      start: PLAIN_HEADER_BYTES,
      bytes: sound.length,
    });
  });

  it("finds the sound behind other chunks and in the longer header of a 24-bit export", async () => {
    const sound = Buffer.alloc(60, 1);
    const plain = plainWav(sound, STUDIO);
    const fmt = Buffer.concat([plain.subarray(20, 36), Buffer.alloc(24)]);
    fmt.writeUInt16LE(0xfffe, 0);
    fmt.writeUInt16LE(22, 16);
    fmt.writeUInt16LE(1, 24);
    const chunk = (id: string, body: Buffer) => {
      const head = Buffer.alloc(8);
      head.write(id, 0, "latin1");
      head.writeUInt32LE(body.length, 4);
      return Buffer.concat([head, body]);
    };
    const body = Buffer.concat([
      Buffer.from("WAVE"),
      chunk("bext", Buffer.alloc(602)),
      chunk("fmt ", fmt),
      chunk("data", sound),
    ]);
    const wav = chunk("RIFF", body);
    const found = await read(wav);
    expect(found).toMatchObject({ bits: 24, float: false, bytes: 60 });
    expect(wav.subarray(found?.start, (found?.start ?? 0) + 60)).toEqual(sound);
  });

  it("gives null for what it cannot read to the sample", async () => {
    const sound = Buffer.alloc(40);
    const eightBit = plainWav(sound, CD);
    eightBit.writeUInt16LE(8, 34);
    const compressed = plainWav(sound, CD);
    compressed.writeUInt16LE(2, 20);
    expect(await read(eightBit)).toBeNull();
    expect(await read(compressed)).toBeNull();
    expect(await read(Buffer.from("ID3 not a wav"))).toBeNull();
    expect(await read(plainWav(sound, CD).subarray(0, 60))).toBeNull();
    expect(await read(Buffer.alloc(0))).toBeNull();
  });

  it.each([
    { sampleRate: 8000, channels: 1 },
    { sampleRate: 384_000, channels: 2 },
    { sampleRate: 48_000, channels: 32 },
  ])("reads $channels channels at $sampleRate Hz", async (named) => {
    const format = { ...CD, ...named };
    expect(await read(plainWav(Buffer.alloc(frameBytes(format)), format))).toMatchObject(named);
  });

  it.each([
    { sampleRate: 1, channels: 1 },
    { sampleRate: 7999, channels: 2 },
    { sampleRate: 384_001, channels: 2 },
    { sampleRate: 48_000, channels: 33 },
  ])("gives null for $channels channels at $sampleRate Hz", async (named) => {
    const format = { ...CD, ...named };
    const wav = plainWav(Buffer.alloc(frameBytes(format)), format);
    expect(await read(wav)).toBeNull();
    expect(plainHeaderFormat(wav.subarray(0, PLAIN_HEADER_BYTES))).toBeNull();
  });
});

describe("plainHeaderFormat", () => {
  it("reads the header of a stream", () => {
    const header = plainWav(Buffer.alloc(4), STUDIO).subarray(0, PLAIN_HEADER_BYTES);
    expect(plainHeaderFormat(header)).toEqual(STUDIO);
    expect(plainHeaderFormat(header.subarray(0, 20))).toBeNull();
    expect(plainHeaderFormat(Buffer.alloc(PLAIN_HEADER_BYTES))).toBeNull();
  });
});

describe("sampleAt", () => {
  it("is 1 at full scale, whatever the depth", () => {
    const sound = Buffer.alloc(8);
    sound.writeInt16LE(-32_768, 0);
    expect(sampleAt(sound, 0, CD)).toBe(-1);
    sound.writeIntLE(2 ** 22, 0, 3);
    expect(sampleAt(sound, 0, STUDIO)).toBe(0.5);
    sound.writeFloatLE(0.25, 0);
    expect(sampleAt(sound, 0, FLOAT)).toBe(0.25);
  });
});

describe("fadedInto", () => {
  it.each([CD, STUDIO, FLOAT])("starts and ends as the original at $bits bits", (format) => {
    const frames = format.sampleRate / 10;
    const size = frameBytes(format);
    const original = Buffer.alloc(frames * size);
    const marked = Buffer.alloc(frames * size);
    const bytes = format.bits / 8;
    for (let offset = 0; offset < marked.length; offset += bytes) {
      if (format.float) marked.writeFloatLE(0.5, offset);
      else marked.writeIntLE(1000, offset, bytes);
    }
    const out = fadedInto(original, marked, format);
    const at = (frame: number) => sampleAt(out, frame * size, format);
    const full = sampleAt(marked, 0, format);
    expect(at(0) / full).toBeLessThan(0.001);
    expect(at(frames - 1) / full).toBeLessThan(0.001);
    expect(at(frames / 2)).toBe(full);
    const halfway = Math.round(format.sampleRate * 0.005);
    expect(at(halfway) / full).toBeCloseTo(0.5, 1);
    for (let frame = 1; frame < frames / 2; frame += 1) {
      expect(at(frame)).toBeGreaterThanOrEqual(at(frame - 1));
    }
  });
});
