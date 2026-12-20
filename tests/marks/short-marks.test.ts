import { execFile } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { addShortMark, findShortMarks, planMarks, type MarkPlan } from "@/server/audio/short-marks";
import { readWavSound } from "@/server/audio/wav";
import { shortMarkOf } from "@/server/domain/leaks/marking";
import { WINDOW_SECONDS } from "@/server/domain/leaks/windows";
import { noiseWav } from "./generated-sound";

/*
 * Short marks with the real audiowmark and LAME. Without them this fails on
 * purpose: a skipped check would look like a passed one.
 */

const run = promisify(execFile);
const RATE = 44_100;
const FRAME_BYTES = 4;

let programs: MarkingPrograms;
let tool: MarkingTool;
let dir: string;
let files: { newWorkFile(): Promise<string>; discard(file: string): Promise<void> };
let count = 0;
const newFile = () => path.join(dir, String((count += 1)));

beforeAll(async () => {
  const found = await findMarkingPrograms(process.env.PATH);
  if (!found) throw new Error("audiowmark and lame are not installed: run the marks-check image");
  programs = found;
  tool = createMarkingTool(found);
  dir = await mkdtemp(path.join(tmpdir(), "short-marks-check-"));
  await mkdir(path.join(dir, "work"));
  files = {
    newWorkFile: () => Promise.resolve(path.join(dir, "work", String((count += 1)))),
    discard: (file) => rm(file, { force: true }),
  };
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Two minutes and a half with a quiet intro, a break and an outro. */
const level = (second: number) =>
  second < 8 || (second > 70 && second < 82) || second > 142 ? 0.15 : 1;

describe("a short mark in a WAV", () => {
  const master = noiseWav(150, { level });
  const key = randomBytes(16).toString("hex");
  const mark = shortMarkOf(randomInt(2 ** 20));
  let input: string;
  let plan: MarkPlan;
  let copy: string;

  beforeAll(async () => {
    input = newFile();
    await writeFile(input, master);
    plan = await planMarks(tool, input);
    copy = newFile();
    expect(
      await addShortMark(tool, { input, output: copy, format: "wav", key, mark, plan, files }),
    ).toBe(true);
  });

  const search = (file: string) =>
    findShortMarks(tool, { input: file, key, plans: [plan], files }, (_, marks) =>
      Promise.resolve(marks),
    );

  it("leaves every byte outside a few short windows as it was", async () => {
    const before = master;
    const after = await readFile(copy);
    const sound = (await readWavSound(input))!;
    expect(after.length).toBe(before.length);
    let changed = 0;
    for (let at = sound.start; at < before.length; at += FRAME_BYTES) {
      if (before.readInt32LE(at) === after.readInt32LE(at)) continue;
      changed += 1;
      const second = (at - sound.start) / FRAME_BYTES / RATE;
      const inside = plan.sets.some((set) =>
        set.some((start) => second >= start && second < start + WINDOW_SECONDS),
      );
      expect(inside).toBe(true);
    }
    expect(changed).toBeGreaterThan(0);
    // The fewest windows are about 2 s each.
    expect(changed / RATE).toBeLessThan(12 * WINDOW_SECONDS);
    expect(before.subarray(0, sound.start)).toEqual(after.subarray(0, sound.start));
  });

  it.each([320, 192, 128])("is read back after MP3 at %i kbit/s", async (kbits) => {
    const mp3 = newFile();
    await run(programs.lame, ["--quiet", "-b", String(kbits), copy, mp3]);
    expect(await search(mp3)).toEqual([mark]);
  });

  it("is read back as it is, and in the second half of the track only", async () => {
    expect(await search(copy)).toEqual([mark]);
    const half = await readFile(copy);
    const sound = (await readWavSound(copy))!;
    const cut = sound.start + Math.round(75 * RATE) * FRAME_BYTES;
    const header = Buffer.from(half.subarray(0, sound.start));
    header.writeUInt32LE(half.length - cut, sound.start - 4);
    header.writeUInt32LE(sound.start - 8 + half.length - cut, 4);
    const clip = newFile();
    await writeFile(clip, Buffer.concat([header, half.subarray(cut)]));
    expect(await search(clip)).toEqual([mark]);
  });

  it("is not found in the original, nor with another key", async () => {
    expect(await search(input)).toEqual([]);
    const other = randomBytes(16).toString("hex");
    expect(
      await findShortMarks(tool, { input: copy, key: other, plans: [plan], files }, (_, marks) =>
        Promise.resolve(marks),
      ),
    ).not.toContain(mark);
  });
});

it("marks an MP3 in short windows and keeps it an MP3", async () => {
  const wav = newFile();
  await writeFile(wav, noiseWav(150, { level, seed: 4 }));
  const mp3 = newFile();
  await run(programs.lame, ["--quiet", "-b", "192", wav, mp3]);
  const plan = await planMarks(tool, mp3);
  const key = randomBytes(16).toString("hex");
  const mark = shortMarkOf(randomInt(2 ** 20));
  const output = newFile();
  expect(
    await addShortMark(tool, { input: mp3, output, format: "mp3", key, mark, plan, files }),
  ).toBe(true);
  const bytes = await readFile(output);
  expect(bytes[0]).toBe(0xff);
  expect(
    await findShortMarks(tool, { input: output, key, plans: [plan], files }, (_, marks) =>
      Promise.resolve(marks),
    ),
  ).toEqual([mark]);
});
