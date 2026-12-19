import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createMarkingTool,
  findMarkingPrograms,
  type MarkingPrograms,
  type MarkingTool,
} from "@/server/audio/marking-tool";
import { noiseWav } from "./generated-sound";

/*
 * The app's own code with the real audiowmark and LAME. Without them this
 * fails on purpose: a skipped check would look like a passed one.
 */

const run = promisify(execFile);
const hex = () => randomBytes(16).toString("hex");

let programs: MarkingPrograms;
let tool: MarkingTool;
let dir: string;
beforeAll(async () => {
  const found = await findMarkingPrograms(process.env.PATH);
  if (!found) throw new Error("audiowmark and lame are not installed: run the marks-check image");
  programs = found;
  tool = createMarkingTool(found);
  dir = await mkdtemp(path.join(tmpdir(), "marks-check-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

let files = 0;
const newFile = () => path.join(dir, String((files += 1)));
async function fileOf(bytes: Buffer): Promise<string> {
  const file = newFile();
  await writeFile(file, bytes);
  return file;
}

async function marked(sound: Buffer, format: "wav" | "mp3" = "wav") {
  const [key, mark, output] = [hex(), hex(), newFile()];
  await tool.add({ input: await fileOf(sound), output, format, key, mark });
  return { key, mark, output };
}

/** The format fields and the length of the sound in a WAV. */
function formatOf(wav: Buffer) {
  const fmt = wav.indexOf("fmt ");
  const data = wav.indexOf("data");
  return {
    channels: wav.readUInt16LE(fmt + 10),
    sampleRate: wav.readUInt32LE(fmt + 12),
    bits: wav.readUInt16LE(fmt + 22),
    soundBytes: wav.readUInt32LE(data + 4),
  };
}

async function mp3Of(input: string, kbits: number): Promise<Buffer> {
  const output = newFile();
  await run(programs.lame, ["--quiet", "-b", String(kbits), input, output]);
  return readFile(output);
}

describe("a marked WAV", () => {
  const master = noiseWav(90);
  let copy: Awaited<ReturnType<typeof marked>>;
  beforeAll(async () => {
    copy = await marked(master);
  });

  it("keeps its rate, depth, channels and length, and differs from the master", async () => {
    const wav = await readFile(copy.output);
    expect(formatOf(wav)).toEqual(formatOf(master));
    expect(wav.equals(master)).toBe(false);
  });

  it("is the same file every time, so a download can be resumed", async () => {
    const again = newFile();
    const input = await fileOf(master);
    await tool.add({ ...copy, input, output: again, format: "wav" });
    expect((await readFile(again)).equals(await readFile(copy.output))).toBe(true);
  });

  it("is read back as it is", async () => {
    expect(await tool.find({ input: copy.output, key: copy.key, detectSpeed: false })).toContain(
      copy.mark,
    );
  });

  it("is read back after MP3 at 128 kbit/s and a cut to 30 seconds", async () => {
    const mp3 = await mp3Of(copy.output, 128);
    // Constant 128 kbit/s is 16,000 bytes a second: 30 s from the middle.
    const clip = await fileOf(mp3.subarray(40 * 16_000, 70 * 16_000));
    expect(await tool.find({ input: clip, key: copy.key, detectSpeed: false })).toContain(
      copy.mark,
    );
  });

  it("is read back after it was sped up by 4%, with the slower search", async () => {
    const faster = await readFile(copy.output);
    const rate = faster.indexOf("fmt ") + 12;
    faster.writeUInt32LE(Math.round(44_100 * 1.04), rate);
    const input = await fileOf(faster);
    expect(await tool.find({ input, key: copy.key, detectSpeed: true })).toContain(copy.mark);
  });

  it("says nothing to another workspace's key", async () => {
    expect(await tool.find({ input: copy.output, key: hex(), detectSpeed: false })).not.toContain(
      copy.mark,
    );
  });
});

/** 16-bit samples of a plain WAV. */
function samplesOf(wav: Buffer): Int16Array {
  const start = wav.indexOf("data") + 8;
  const sound = wav.subarray(start, start + wav.readUInt32LE(start - 4));
  return new Int16Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.length));
}

it("leaves a master that peaks at full scale as loud as it was, with the mark far below it", async () => {
  // Turned up until its peaks clip: audiowmark's own limiter would turn all of it down.
  const master = noiseWav(30);
  const loud = samplesOf(master).map((value) => Math.max(-32_768, Math.min(32_767, value * 2.5)));
  const loudMaster = Buffer.concat([master.subarray(0, 44), Buffer.from(loud.buffer)]);
  const copy = samplesOf(await readFile((await marked(loudMaster)).output));

  let together = 0;
  let masterPower = 0;
  let differencePower = 0;
  for (const [index, value] of loud.entries()) {
    const sample = copy[index] ?? 0;
    together += value * sample;
    masterPower += value * value;
    differencePower += (sample - value) ** 2;
  }
  // With the limiter this was 0.982 (-0.16 dB), and the difference -29.5 dB.
  expect(Math.abs(together / masterPower - 1)).toBeLessThan(0.002);
  expect(10 * Math.log10(differencePower / masterPower)).toBeLessThan(-33);
});

it("keeps a 24-bit 48 kHz WAV at 24 bits and 48 kHz", async () => {
  const master = noiseWav(30, { bits: 24, sampleRate: 48_000 });
  const { key, mark, output } = await marked(master);
  expect(formatOf(await readFile(output))).toEqual(formatOf(master));
  expect(await tool.find({ input: output, key, detectSpeed: false })).toContain(mark);
});

it("keeps an MP3 an MP3, at 320 kbit/s", async () => {
  const mp3 = await mp3Of(await fileOf(noiseWav(45)), 192);
  const { key, mark, output } = await marked(mp3, "mp3");
  const bytes = await readFile(output);
  // Frame sync, MPEG-1 Layer III, bit rate index 14: 320 kbit/s.
  expect(bytes[0]).toBe(0xff);
  expect((bytes[1] ?? 0) & 0xfe).toBe(0xfa);
  expect((bytes[2] ?? 0) >> 4).toBe(14);
  expect(await tool.find({ input: output, key, detectSpeed: false })).toContain(mark);
});

it("finds no stored mark in a clean file", async () => {
  const { key, mark } = await marked(noiseWav(30));
  const clean = await fileOf(noiseWav(30, { seed: 9 }));
  expect(await tool.find({ input: clean, key, detectSpeed: false })).not.toContain(mark);
});

it("fails for a file that is not audio, instead of finding nothing", async () => {
  const notes = await fileOf(Buffer.from("not a song".repeat(500)));
  await expect(tool.find({ input: notes, key: hex(), detectSpeed: false })).rejects.toMatchObject({
    reason: "failed",
  });
  await expect(marked(Buffer.from("not a song".repeat(500)))).rejects.toMatchObject({
    reason: "failed",
  });
});
