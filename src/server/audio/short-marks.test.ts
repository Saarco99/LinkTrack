import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { noiseWav } from "@tests/marks/generated-sound";
import { createFakeMarkingTool, type FakeMarkingTool } from "@tests/support/fake-marking";
import { WINDOW_COUNTS, WINDOW_SECONDS } from "@/server/domain/leaks/windows";
import { MarkingError, MP3_KBITS } from "./marking-tool";
import { addShortMark, findShortMarks, planMarks, type MarkPlan } from "./short-marks";

// Everything around the programs: which samples change, and where a copy is
// read. tests/marks has the same with the real audiowmark and LAME.

const KEY = "0b0fa6bff50d4a1ea784bc557aeb8efb";
const MARK = "4c1d9";
const RATE = 8000;
const FRAME_BYTES = 4;
const HEADER = 44;

/** A minute and a half with a different loudness every few seconds, and two breaks. */
const level = (second: number) =>
  second > 30 && second < 38 ? 0.1 : second > 70 && second < 76 ? 0.12 : 1 - (second % 7) / 10;
const master = noiseWav(90, { sampleRate: RATE, level });

let dir: string;
let tool: FakeMarkingTool;
let plan: MarkPlan;
const files = {
  newWorkFile: () => Promise.resolve(path.join(dir, "work", randomUUID())),
  discard: (file: string) => rm(file, { force: true }),
};
async function fileOf(bytes: Buffer): Promise<string> {
  const file = path.join(dir, randomUUID());
  await writeFile(file, bytes);
  return file;
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "linktrack-short-marks-"));
  await mkdir(path.join(dir, "work"));
  plan = await planMarks(createFakeMarkingTool(), await fileOf(master));
});
beforeEach(() => {
  tool = createFakeMarkingTool();
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function copyOf(
  sound: Buffer,
  of: MarkPlan = plan,
  format: "wav" | "mp3" = "wav",
  heard?: (step: string) => void,
) {
  const output = path.join(dir, randomUUID());
  const input = await fileOf(sound);
  const job = { input, output, format, key: KEY, mark: MARK, plan: of, files, heard };
  const done = await addShortMark(tool, job);
  return { done, output };
}

/** The frames that differ, as the first and last second of each changed stretch. */
function changes(before: Buffer, after: Buffer): [from: number, to: number][] {
  expect(after.length).toBe(before.length);
  const found: [number, number][] = [];
  for (let at = HEADER; at < before.length; at += FRAME_BYTES) {
    if (before.readInt32LE(at) === after.readInt32LE(at)) continue;
    const second = (at - HEADER) / FRAME_BYTES / RATE;
    const last = found.at(-1);
    if (last && second - last[1] < 1) last[1] = second;
    else found.push([second, second]);
  }
  return found;
}

const search = async (sound: Buffer, plans: MarkPlan[] = [plan]) =>
  findShortMarks(tool, { input: await fileOf(sound), key: KEY, plans, files }, (_, marks) =>
    Promise.resolve(marks),
  );

/** Cuts seconds off the sound of a plain WAV, at either end. */
function cut(wav: Buffer, from: number, to = Infinity): Buffer {
  const at = (second: number) =>
    Math.min(wav.length, HEADER + Math.round(second * RATE) * FRAME_BYTES);
  const sound = wav.subarray(at(from), at(to));
  const header = Buffer.from(wav.subarray(0, HEADER));
  header.writeUInt32LE(sound.length, 40);
  header.writeUInt32LE(HEADER - 8 + sound.length, 4);
  return Buffer.concat([header, sound]);
}

describe("planMarks", () => {
  it("offers a few sets of windows, the smallest first, in the quiet breaks", () => {
    expect(plan.seconds).toBe(90);
    expect(plan.sets.map((set) => set.length)).toEqual([...WINDOW_COUNTS]);
    const smallest = plan.sets[0] ?? [];
    expect(smallest.some((start) => start >= 29.9 && start + WINDOW_SECONDS <= 38.1)).toBe(true);
    expect(smallest.some((start) => start >= 69.9 && start + WINDOW_SECONDS <= 76.1)).toBe(true);
  });

  it("offers nothing for silence and for sound of a few seconds", async () => {
    const silent = noiseWav(60, { sampleRate: RATE, level: () => 0 });
    expect((await planMarks(tool, await fileOf(silent))).sets).toEqual([]);
    expect((await planMarks(tool, await fileOf(noiseWav(5, { sampleRate: RATE })))).sets).toEqual(
      [],
    );
  });

  it("leaves a file with an unusual header to the marking program", async () => {
    const wav = Buffer.from(noiseWav(5, { sampleRate: RATE }));
    wav.writeUInt32LE(1, 24);
    tool.heard = wav;
    await expect(planMarks(tool, await fileOf(wav))).rejects.toMatchObject({ reason: "failed" });
  });
});

describe("addShortMark", () => {
  it("changes nothing outside the windows of the smallest set", async () => {
    const { done, output } = await copyOf(master);
    expect(done).toBe(true);
    const found = changes(master, await readFile(output));
    expect(found.length).toBeGreaterThan(0);
    for (const [from, to] of found) {
      const inside = plan.sets[0]?.some(
        (start) => from >= start && to < start + WINDOW_SECONDS + 1 / RATE,
      );
      expect(inside, `${from} to ${to}`).toBe(true);
    }
    expect(await readdir(path.join(dir, "work"))).toEqual([]);
  });

  it("keeps everything else in the file, such as the chunks of a DAW", async () => {
    const extra = Buffer.alloc(20, 7);
    extra.write("bext", 0);
    extra.writeUInt32LE(12, 4);
    const wav = Buffer.concat([master.subarray(0, 36), extra, master.subarray(36)]);
    wav.writeUInt32LE(wav.length - 8, 4);
    const copy = await readFile((await copyOf(wav)).output);
    expect(copy.length).toBe(wav.length);
    expect(copy.subarray(0, HEADER + extra.length)).toEqual(wav.subarray(0, HEADER + extra.length));
  });

  it("takes more windows only when the mark cannot be read back", async () => {
    tool.weakClips = 1;
    const { done, output } = await copyOf(master);
    expect(done).toBe(true);
    expect(tool.addedShort).toEqual([MARK, MARK]);
    expect(await search(await readFile(output))).toEqual([MARK]);
  });

  it("writes nothing when no set can be read back", async () => {
    tool.weakClips = WINDOW_COUNTS.length;
    const { done, output } = await copyOf(master);
    expect(done).toBe(false);
    await expect(readFile(output)).rejects.toThrow();
    expect(await readdir(path.join(dir, "work"))).toEqual([]);
  });

  it("marks the sound of a file that has to be decoded, for an MP3 and for a WAV", async () => {
    tool.heard = master;
    for (const format of ["mp3", "wav"] as const) {
      const { done, output } = await copyOf(Buffer.from("no WAV"), plan, format);
      expect(done).toBe(true);
      const copy = await readFile(output);
      expect(changes(master, copy)).not.toEqual([]);
      expect(await search(copy)).toEqual([MARK]);
    }
  });

  it("writes an MP3 while the mark is checked, and stops when it is too weak", async () => {
    const encodeMp3 = tool.encodeMp3.bind(tool);
    const stopped: boolean[] = [];
    tool.heard = master;
    tool.weakClips = 1;
    tool.encodeMp3 = async (job) => {
      if (job.kbits !== MP3_KBITS) return encodeMp3(job);
      // Longer than the check, as the real program.
      await new Promise((resolve) => setTimeout(resolve, 200));
      stopped.push(job.signal?.aborted ?? false);
      if (job.signal?.aborted) throw new MarkingError("stopped");
      await encodeMp3(job);
    };
    const heard: string[] = [];
    const { done, output } = await copyOf(master, plan, "mp3", (step) => heard.push(step));
    expect(done).toBe(true);
    expect(stopped).toEqual([true, false]);
    expect(await search(await readFile(output))).toEqual([MARK]);
    expect(new Set(heard)).toEqual(new Set(["cut", "check", "write"]));
    expect(await readdir(path.join(dir, "work"))).toEqual([]);
  });

  it("stops, and leaves no work files, when the program fails", async () => {
    tool.broken = true;
    await expect(copyOf(master)).rejects.toMatchObject({ reason: "failed" });
    expect(await readdir(path.join(dir, "work"))).toEqual([]);
  });
});

describe("findShortMarks", () => {
  let copy: Buffer;
  beforeAll(async () => {
    tool = createFakeMarkingTool();
    copy = await readFile((await copyOf(master)).output);
  });

  it("reads the mark of a whole copy, and nothing in the original", async () => {
    expect(await search(copy)).toEqual([MARK]);
    expect(await search(master)).toEqual([]);
  });

  it("reads a copy that lost its start", async () => {
    expect(await search(cut(copy, 3.3))).toEqual([MARK]);
  });

  it("picks the right track among others", async () => {
    const others = await Promise.all(
      [3, 4].map(async (seed) =>
        planMarks(
          tool,
          await fileOf(
            noiseWav(90, {
              seed,
              sampleRate: RATE,
              level: (second) => 1 - ((second * seed) % 11) / 12,
            }),
          ),
        ),
      ),
    );
    expect(await search(copy, [...others, plan])).toEqual([MARK]);
  });

  it("does not search at all without a track that fits", async () => {
    const stranger = noiseWav(90, {
      seed: 5,
      sampleRate: RATE,
      level: (second) => 1 - ((second * 3) % 13) / 14,
    });
    expect(await search(stranger)).toEqual([]);
    expect(await search(copy, [])).toEqual([]);
    expect(tool.shortSearches).toBe(0);
  });
});
