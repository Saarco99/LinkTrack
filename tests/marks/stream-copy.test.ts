import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findProgram } from "@/server/audio/programs";
import { findStreamEncoder, STREAM_KBITS, type StreamEncoder } from "@/server/audio/stream-encoder";
import { noiseWav } from "./generated-sound";

/*
 * The stream copy with the real LAME, which the worker image ships. Without it
 * this fails on purpose: a skipped check would look like a passed one.
 */

const run = promisify(execFile);
let encoder: StreamEncoder;
let lame: string;
let dir: string;
beforeAll(async () => {
  const found = await findStreamEncoder(process.env.PATH);
  const program = await findProgram("lame", process.env.PATH ?? "");
  if (!found || !program) throw new Error("lame is not installed: run the marks-check image");
  encoder = found;
  lame = program;
  dir = await mkdtemp(path.join(tmpdir(), "stream-copy-check-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Seconds of sound in a 16-bit WAV. */
async function secondsOf(wav: string): Promise<number> {
  const bytes = await readFile(wav);
  const fmt = bytes.indexOf("fmt ");
  const data = bytes.indexOf("data");
  const frameBytes = bytes.readUInt16LE(fmt + 20);
  return bytes.readUInt32LE(data + 4) / frameBytes / bytes.readUInt32LE(fmt + 12);
}

describe.each([
  { name: "16-bit 44.1 kHz", sampleRate: 44_100, bits: 16 as const },
  { name: "24-bit 48 kHz", sampleRate: 48_000, bits: 24 as const },
])("the stream copy of a $name WAV", ({ sampleRate, bits }) => {
  const seconds = 30;
  let master: string;
  let copy: string;
  beforeAll(async () => {
    master = path.join(dir, `master-${bits}.wav`);
    copy = path.join(dir, `copy-${bits}.mp3`);
    await writeFile(master, noiseWav(seconds, { sampleRate, bits }));
    await encoder.encode({ input: master, format: "wav", output: copy });
  });

  it("is an MP3 at 320 kbit/s, far smaller than the WAV", async () => {
    const head = await readFile(copy).then((bytes) => bytes.subarray(0, 2));
    // An MPEG-1 Layer III frame header.
    expect(head[0]).toBe(0xff);
    expect((head[1] ?? 0) & 0xfe).toBe(0xfa);
    const size = (await stat(copy)).size;
    expect(size / seconds).toBeGreaterThan(((STREAM_KBITS * 1000) / 8) * 0.98);
    expect(size / seconds).toBeLessThan(((STREAM_KBITS * 1000) / 8) * 1.03);
    expect(size).toBeLessThan((await stat(master)).size / 4);
  });

  it("is as long as the WAV, give or take one MP3 frame", async () => {
    const decoded = path.join(dir, `decoded-${bits}.wav`);
    await run(lame, ["--quiet", "--decode", copy, decoded]);
    expect(Math.abs((await secondsOf(decoded)) - seconds)).toBeLessThan(0.05);
  });
});

it("fails for a file that is not audio", async () => {
  const input = path.join(dir, "not-audio.wav");
  await writeFile(input, "not a WAV at all");
  await expect(
    encoder.encode({ input, format: "wav", output: path.join(dir, "not-audio.mp3") }),
  ).rejects.toMatchObject({ reason: "failed" });
});
