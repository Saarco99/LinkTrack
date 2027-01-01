import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIP_KBITS, createClipEncoder, cutOut } from "./clip-encoder";
import { plainHeader, plainWav, sampleAt, type PcmFormat } from "./wav";

// Some tests start real programs, which is slow while the whole suite runs.
vi.setConfig({ testTimeout: 40_000 });

const format: PcmFormat = { sampleRate: 8000, channels: 2, bits: 16, float: false };
const FRAME = 4;

/** Every frame holds the number of the second it is in, so a cut shows where it was made. */
function countingWav(seconds: number): Buffer {
  const sound = Buffer.alloc(seconds * format.sampleRate * FRAME);
  for (let frame = 0; frame < seconds * format.sampleRate; frame += 1) {
    const value = 1000 + Math.floor(frame / format.sampleRate);
    sound.writeInt16LE(value, frame * FRAME);
    sound.writeInt16LE(value, frame * FRAME + 2);
  }
  return plainWav(sound, format);
}

async function* inPieces(bytes: Buffer, size: number) {
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield bytes.subarray(offset, offset + size);
  }
}

/** The number at a moment of the cut. */
const at = (cut: Buffer, seconds: number) =>
  cut.readInt16LE(44 + Math.floor(seconds * format.sampleRate) * FRAME);
const secondsOf = (cut: Buffer) => (cut.length - 44) / FRAME / format.sampleRate;

describe("cutOut", () => {
  it.each([7, 1000, 1_000_000])("gives the asked seconds, in pieces of %i bytes", async (size) => {
    const cut = await cutOut(inPieces(countingWav(10), size), { startSeconds: 3, seconds: 4 });
    expect(secondsOf(cut)).toBe(4);
    expect(cut.readUInt32LE(40)).toBe(cut.length - 44);
    expect([0.5, 1.5, 2.5, 3.5].map((second) => at(cut, second))).toEqual([1003, 1004, 1005, 1006]);
  });

  it("starts and ends in silence, so that a repeat makes no click", async () => {
    const cut = await cutOut(inPieces(countingWav(10), 999), { startSeconds: 3, seconds: 4 });
    expect(Math.abs(sampleAt(cut, 44, format))).toBeLessThan(0.001);
    expect(Math.abs(sampleAt(cut, cut.length - 2, format))).toBeLessThan(0.001);
    expect(at(cut, 0.02)).toBe(1003);
  });

  it("gives the last seconds of a file that is shorter than thought", async () => {
    const cut = await cutOut(inPieces(countingWav(10), 999), { startSeconds: 8, seconds: 4 });
    expect(secondsOf(cut)).toBe(4);
    expect(at(cut, 0.5)).toBe(1006);
    const whole = await cutOut(inPieces(countingWav(3), 999), { startSeconds: 8, seconds: 4 });
    expect(secondsOf(whole)).toBe(3);
    expect(at(whole, 0.5)).toBe(1000);
  });

  it("reads no further than the part", async () => {
    let given = 0;
    async function* counted() {
      for await (const piece of inPieces(countingWav(60), 8000)) {
        given += piece.length;
        yield piece;
      }
    }
    await cutOut(counted(), { startSeconds: 1, seconds: 2 });
    expect(given).toBeLessThan(4 * format.sampleRate * FRAME);
  });

  it("fails for a file that breaks off, or is no sound", async () => {
    const broken = countingWav(10).subarray(0, 44 + 5 * format.sampleRate * FRAME);
    const part = { startSeconds: 3, seconds: 4 };
    await expect(cutOut(inPieces(broken, 999), part)).rejects.toMatchObject({ reason: "failed" });
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(500), countingWav(0)]) {
      await expect(cutOut(inPieces(bytes, 99), part)).rejects.toMatchObject({ reason: "failed" });
    }
  });
});

it("refuses more sound than LAME takes, before any of it is kept", async () => {
  const wide: PcmFormat = { sampleRate: 192_000, channels: 8, bits: 32, float: false };
  let given = 0;
  async function* endless() {
    yield plainHeader(60 * wide.sampleRate * 32, wide);
    for (; given < 100; given += 1) yield Buffer.alloc(1024);
  }
  const cut = cutOut(endless(), { startSeconds: 0, seconds: 45 });
  await expect(cut).rejects.toMatchObject({ reason: "failed" });
  expect(given).toBe(0);
});

describe("clip encoder", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "linktrack-clip-test-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  // Small scripts stand in for the programs; the real ones are tested in tests/marks.
  async function program(name: string, body: string) {
    const file = path.join(dir, "bin", name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      `#!${process.execPath}\nconst fs = require("node:fs");\nconst args = process.argv.slice(2);\n${body}`,
    );
    await chmod(file, 0o755);
    return file;
  }

  it("unpacks the file and writes the part as a light MP3", async () => {
    const input = path.join(dir, "in.flac");
    const output = path.join(dir, "out.mp3");
    await writeFile(input, countingWav(10));
    const encoder = createClipEncoder({
      audiowmark: await program("audiowmark", "process.stdout.write(fs.readFileSync(args.at(-3)))"),
      lame: await program(
        "lame",
        `fs.writeFileSync(args.at(-1), fs.readFileSync(0));
fs.writeFileSync(args.at(-1) + ".seen", JSON.stringify(args));`,
      ),
    });
    await encoder.encode({ input, output, startSeconds: 3, seconds: 4 });
    const cut = await readFile(output);
    expect(secondsOf(cut)).toBe(4);
    expect(at(cut, 0.5)).toBe(1003);
    const args = JSON.parse(await readFile(`${output}.seen`, "utf8")) as string[];
    expect(args).toEqual(["--quiet", "-b", String(CLIP_KBITS), "--noreplaygain", "-", output]);
  });

  it("fails when a program does", async () => {
    const encoder = createClipEncoder({
      audiowmark: await program("audiowmark", "process.exit(1)"),
      lame: await program("lame", "process.exit(0)"),
    });
    const job = { input: "in", output: path.join(dir, "out.mp3"), startSeconds: 0, seconds: 4 };
    await expect(encoder.encode(job)).rejects.toMatchObject({ reason: "failed" });
  });
});
