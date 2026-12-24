import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createMarkingTool,
  findMarkingPrograms,
  type MarkingTool,
} from "@/server/audio/marking-tool";
import { addShortMark, findShortMarks, planMarks } from "@/server/audio/short-marks";
import { findStreamEncoder, STREAM_KBITS, type StreamEncoder } from "@/server/audio/stream-encoder";
import { readWavSound } from "@/server/audio/wav";
import type { AudioFormat } from "@/server/domain/audio";
import { checkUpload } from "@/server/domain/upload-check";
import { wavLevels } from "@/server/domain/wav-levels";
import { aiffFrom, flacFrom, type AiffOptions } from "./generated-formats";
import { noiseWav, wavOf } from "./generated-sound";

/*
 * Uploaded FLAC and AIFF files with the real audiowmark and LAME: unpacked to
 * the sample, turned into the copy people hear, and downloaded with a mark
 * that Find the leak reads. Without the programs this fails on purpose.
 */

let tool: MarkingTool;
let encoder: StreamEncoder;
let dir: string;
let files: { newWorkFile(): Promise<string>; discard(file: string): Promise<void> };
let count = 0;
const newFile = () => path.join(dir, String((count += 1)));

beforeAll(async () => {
  const programs = await findMarkingPrograms(process.env.PATH);
  const found = await findStreamEncoder(process.env.PATH);
  if (!programs || !found) throw new Error("run the marks-check image: it has the programs");
  tool = createMarkingTool(programs);
  encoder = found;
  dir = await mkdtemp(path.join(tmpdir(), "packed-check-"));
  await mkdir(path.join(dir, "work"));
  files = {
    newWorkFile: () => Promise.resolve(path.join(dir, "work", String((count += 1)))),
    discard: (file) => rm(file, { force: true }),
  };
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function fileOf(bytes: Buffer): Promise<string> {
  const file = newFile();
  await writeFile(file, bytes);
  return file;
}

/** Only one of the two channels. */
function monoOf(wav: Buffer): Buffer {
  const bytes = wav.readUInt16LE(34) / 8;
  const sound = Buffer.alloc((wav.length - 44) / 2);
  for (let at = 0; at < sound.length; at += bytes) {
    wav.copy(sound, at, 44 + at * 2, 44 + at * 2 + bytes);
  }
  return wavOf(sound, { channels: 1, sampleRate: wav.readUInt32LE(24), bits: bytes * 8 });
}

/** 32-bit samples from a 16-bit master, as whole numbers or between -1 and 1. */
function wide(wav: Buffer, float: boolean): Buffer {
  const sound = Buffer.alloc((wav.length - 44) * 2);
  for (let at = 0; at < sound.length; at += 4) {
    const value = wav.readInt16LE(44 + at / 2);
    if (float) sound.writeFloatLE(value / 0x8000, at);
    else sound.writeInt32LE(value * 0x10000, at);
  }
  return wavOf(sound, { channels: 2, sampleRate: 44_100, bits: 32 });
}

const seconds = 6;
const cd = noiseWav(seconds);
const aiffc = (wav: Buffer, compression: string, more: AiffOptions = {}) =>
  aiffFrom(wav, { compression, ...more });
const hd = noiseWav(seconds, { bits: 24, sampleRate: 96_000 });
const deep = noiseWav(seconds, { bits: 24 });

const cases: [string, AudioFormat, Buffer, Buffer][] = [
  ["16-bit 44.1 kHz FLAC", "flac", flacFrom(cd), cd],
  ["24-bit 96 kHz FLAC", "flac", flacFrom(hd), hd],
  ["mono FLAC", "flac", flacFrom(monoOf(cd)), monoOf(cd)],
  ["mono 24-bit FLAC", "flac", flacFrom(monoOf(deep)), monoOf(deep)],
  ["16-bit 44.1 kHz AIFF", "aiff", aiffFrom(cd), cd],
  ["24-bit 96 kHz AIFF", "aiff", aiffFrom(hd), hd],
  ["mono AIFF", "aiff", aiffFrom(monoOf(cd)), monoOf(cd)],
  ["AIFF-C sowt", "aiff", aiffc(cd, "sowt"), cd],
  ["24-bit AIFF-C sowt", "aiff", aiffc(deep, "sowt"), deep],
  ["AIFF-C twos", "aiff", aiffc(cd, "twos"), cd],
  ["AIFF-C NONE", "aiff", aiffc(hd, "NONE"), hd],
  ["AIFF-C in24", "aiff", aiffc(deep, "in24"), deep],
  ["AIFF-C in32", "aiff", aiffc(wide(cd, false), "in32"), wide(cd, false)],
  ["AIFF-C fl32", "aiff", aiffc(wide(cd, true), "fl32"), wide(cd, true)],
  ["AIFF-C FL32", "aiff", aiffc(wide(cd, true), "FL32"), wide(cd, true)],
];

describe.each(cases)("a %s", (_, format, file, wav) => {
  it("is accepted, unpacks to the sample, and gets a copy and a waveform", async () => {
    const read = (bytes: Buffer) => (offset: number, length: number) =>
      Promise.resolve(new Uint8Array(bytes.subarray(offset, offset + length)));
    expect(await checkUpload(format, file.length, read(file))).toEqual({ ok: true, format });

    const input = await fileOf(file);
    const unpacked: Buffer[] = [];
    for await (const chunk of tool.decode(input)) unpacked.push(chunk);
    expect(Buffer.concat(unpacked).subarray(44).equals(wav.subarray(44))).toBe(true);

    const output = newFile();
    const waveform = await encoder.encode({ input, format, output });
    expect((await stat(output)).size / seconds).toBeGreaterThan(((STREAM_KBITS * 1000) / 8) * 0.98);
    expect(waveform?.durationMs).toBe(seconds * 1000);
    if (wav.readUInt16LE(34) < 32) {
      expect(waveform).toEqual(await wavLevels(wav.length, read(wav)));
    }
  });
});

describe("a FLAC that breaks in the middle", () => {
  it("gets no copy, instead of half of one", async () => {
    const file = flacFrom(cd);
    file.fill(0x55, file.length / 2, file.length / 2 + 20_000);
    const input = await fileOf(file);
    await expect(
      encoder.encode({ input, format: "flac", output: newFile() }),
    ).rejects.toMatchObject({ reason: "failed" });
  });
});

describe.each([
  ["FLAC", flacFrom],
  ["AIFF", aiffFrom],
])("the download of a %s", (_, packed) => {
  const level = (second: number) => (second < 8 || (second > 40 && second < 50) ? 0.15 : 1);

  it.each([16, 24] as const)(
    "at %i bits is a WAV with the master's own samples around a mark that is found again",
    async (bits) => {
      const master = noiseWav(75, { level, bits });
      const input = await fileOf(packed(master));
      const output = newFile();
      const [key, mark] = ["2327921f0ed8baeb172d046915a66a92", "3c58e"];
      const plan = await planMarks(tool, input);
      expect(plan.seconds).toBe(75);
      expect(
        await addShortMark(tool, { input, output, format: "wav", key, mark, plan, files }),
      ).toBe(true);

      const copy = await readFile(output);
      expect(await readWavSound(output)).toMatchObject({ bits, sampleRate: 44_100, channels: 2 });
      expect(copy.length).toBe(master.length);
      const frame = (2 * bits) / 8;
      let changed = 0;
      for (let at = 44; at < master.length; at += frame) {
        if (master.compare(copy, at, at + frame, at, at + frame) !== 0) changed += 1;
      }
      expect(changed).toBeGreaterThan(0);
      expect(changed / ((master.length - 44) / frame)).toBeLessThan(0.35);

      // Leaked as it is, and as an AIFF or FLAC someone made of it.
      for (const leaked of [copy, aiffFrom(copy), flacFrom(copy)]) {
        const found = await findShortMarks(
          tool,
          { input: await fileOf(leaked), key, plans: [plan], files },
          (__, marks) => Promise.resolve(marks.filter((other) => other === mark)),
        );
        expect(found).toEqual([mark]);
      }
    },
  );

  it("carries the long mark too, for a track without room for short ones", async () => {
    const [key, mark, output] = [
      randomBytes(16).toString("hex"),
      randomBytes(16).toString("hex"),
      newFile(),
    ];
    const input = await fileOf(packed(noiseWav(30)));
    await tool.add({ input, output, format: "wav", key, mark });
    expect((await readFile(output)).subarray(0, 4).toString()).toBe("RIFF");
    const leaked = await fileOf(aiffFrom(await readFile(output)));
    expect(await tool.find({ input: leaked, key, detectSpeed: false })).toContain(mark);
  });
});
