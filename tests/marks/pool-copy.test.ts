import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findClipEncoder } from "@/server/audio/clip-encoder";
import { findMp3Part, mp3Kbits } from "@/server/audio/mp3-part";
import { findProgram } from "@/server/audio/programs";
import { findStreamEncoder, POOL_KBITS } from "@/server/audio/stream-encoder";
import { aiffFrom, flacFrom } from "./generated-formats";
import { noiseWav } from "./generated-sound";

/*
 * The copy that the pool plays, with the real programs that the worker image
 * ships. A listener goes from one file of a track to another, so all of them
 * have to be at the same place at the same second. Without the programs this
 * fails on purpose: a skipped check would look like a passed one.
 */

const run = promisify(execFile);
const SECONDS = 70;
/** The sound begins here, all of a sudden. */
const LOUD_FROM = 50;
const SHORT = { startSeconds: 20, seconds: 45 };
let lame: string;
let dir: string;
beforeAll(async () => {
  const program = await findProgram("lame", process.env.PATH ?? "");
  if (!program) throw new Error("lame is not installed: run the marks-check image");
  lame = program;
  dir = await mkdtemp(path.join(tmpdir(), "pool-copy-check-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** How long an MP3 is, and the second at which its sound begins. */
async function heard(mp3: string): Promise<{ seconds: number; loudFrom: number }> {
  const decoded = `${mp3}.wav`;
  await run(lame, ["--quiet", "--decode", mp3, decoded]);
  const wav = await readFile(decoded);
  const rate = wav.readUInt32LE(24);
  const samples = (wav.length - 44) / 4;
  let at = 0;
  while (at < samples && Math.abs(wav.readInt16LE(44 + at * 4)) < 4000) at += 1;
  return { seconds: samples / rate, loudFrom: at / rate };
}

describe.each(["wav", "flac", "aiff", "mp3"] as const)("the pool's copy of a %s", (format) => {
  it("is light, whole, and in step with what it takes over from", async () => {
    const wav = noiseWav(SECONDS, { level: (second) => (second < LOUD_FROM ? 0.02 : 1) });
    const input = path.join(dir, `upload.${format}`);
    const at = (name: string) => path.join(dir, `${name}-of-${format}.mp3`);
    let before = input;
    if (format === "mp3") {
      await writeFile(path.join(dir, "master.wav"), wav);
      await run(lame, ["--quiet", "-V", "0", path.join(dir, "master.wav"), input]);
    } else {
      const made = { wav: () => wav, flac: () => flacFrom(wav), aiff: () => aiffFrom(wav) };
      await writeFile(input, made[format]());
      before = at("stream");
      const stream = (await findStreamEncoder(process.env.PATH))!;
      await stream.encode({ input, format, output: before });
    }
    const pool = (await findStreamEncoder(process.env.PATH, POOL_KBITS))!;
    await pool.encode({ input, format, output: at("pool") });
    const clip = (await findClipEncoder(process.env.PATH))!;
    await clip.encode({ input, output: at("short"), ...SHORT });

    expect(await mp3Kbits(at("pool"))).toBeCloseTo(POOL_KBITS, 0);
    expect((await stat(at("pool"))).size).toBeLessThan((await stat(before)).size / 1.5);
    const [old, copy, short] = [
      await heard(before),
      await heard(at("pool")),
      await heard(at("short")),
    ];
    expect(Math.abs(copy.seconds - SECONDS)).toBeLessThan(0.03);
    expect(Math.abs(copy.loudFrom - old.loudFrom)).toBeLessThan(0.005);
    expect(Math.abs(short.loudFrom + SHORT.startSeconds - copy.loudFrom)).toBeLessThan(0.005);

    // A short can be cut out of it by its frames, as out of the other copy.
    const part = (await findMp3Part(at("pool"), SHORT))!;
    expect(part.seconds).toBeCloseTo(SHORT.seconds, 1);
    expect((part.end - part.start) / SHORT.seconds / 125).toBeCloseTo(POOL_KBITS, 0);
  });
});
