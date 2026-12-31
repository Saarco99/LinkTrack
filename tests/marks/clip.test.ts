import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLIP_KBITS, findClipEncoder, type ClipEncoder } from "@/server/audio/clip-encoder";
import { findProgram } from "@/server/audio/programs";
import { aiffFrom, flacFrom } from "./generated-formats";
import { noiseWav } from "./generated-sound";

/*
 * The best part of a pool track with the real programs that the worker image
 * ships. Without them this fails on purpose: a skipped check would look like a
 * passed one.
 */

const run = promisify(execFile);
const SECONDS = 70;
const PART = { startSeconds: 20, seconds: 45 };
let encoder: ClipEncoder;
let lame: string;
let dir: string;
beforeAll(async () => {
  const found = await findClipEncoder(process.env.PATH);
  const program = await findProgram("lame", process.env.PATH ?? "");
  if (!found || !program) throw new Error("programs are missing: run the marks-check image");
  encoder = found;
  lame = program;
  dir = await mkdtemp(path.join(tmpdir(), "clip-check-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Loud only from second 30 to 40 of the track. */
const level = (second: number) => (second >= 30 && second < 40 ? 1 : 0.1);

/** How loud each second of a 16-bit stereo WAV is. */
function loudness(wav: Buffer): number[] {
  const rate = wav.readUInt32LE(24);
  const sound = wav.subarray(44);
  const perSecond = rate * 4;
  return Array.from({ length: Math.floor(sound.length / perSecond) }, (_, second) => {
    let sum = 0;
    for (let at = second * perSecond; at < (second + 1) * perSecond; at += 2) {
      sum += Math.abs(sound.readInt16LE(at));
    }
    return sum / (perSecond / 2);
  });
}

describe.each(["wav", "flac", "aiff", "mp3"] as const)("the best part of a %s upload", (format) => {
  it("is the right 45 seconds, as a light MP3", async () => {
    const wav = noiseWav(SECONDS, { level });
    const input = path.join(dir, `upload.${format}`);
    if (format === "mp3") {
      await writeFile(path.join(dir, "master.wav"), wav);
      await run(lame, ["--quiet", "-V", "2", path.join(dir, "master.wav"), input]);
    } else {
      const made = { wav: () => wav, flac: () => flacFrom(wav), aiff: () => aiffFrom(wav) };
      await writeFile(input, made[format]());
    }
    const output = path.join(dir, `part-of-${format}.mp3`);
    await encoder.encode({ input, output, ...PART });

    const size = (await stat(output)).size;
    expect(size / PART.seconds).toBeGreaterThan(((CLIP_KBITS * 1000) / 8) * 0.98);
    expect(size / PART.seconds).toBeLessThan(((CLIP_KBITS * 1000) / 8) * 1.03);

    const decoded = path.join(dir, `part-of-${format}.wav`);
    await run(lame, ["--quiet", "--decode", output, decoded]);
    const seconds = loudness(await readFile(decoded));
    expect(Math.abs(seconds.length - PART.seconds)).toBeLessThanOrEqual(1);
    const loud = seconds.flatMap((value, second) => (value > 2000 ? [second] : []));
    // Second 30 of the track is second 10 of the part; the edges may bleed over.
    expect(loud.filter((second) => second >= 10 && second < 20)).toHaveLength(10);
    expect(loud.every((second) => second >= 9 && second <= 20)).toBe(true);
  });
});
