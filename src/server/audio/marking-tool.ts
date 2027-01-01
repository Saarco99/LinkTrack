import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  marksFrom,
  SHORT_MARK_BITS,
  shortMarksFrom,
  type MarkedFormat,
} from "@/server/domain/leaks/marking";
import {
  findProgram,
  ProgramError,
  readProgram,
  runPipe,
  type ProgramFailure,
  type Step,
} from "./programs";

/*
 * The two programs behind the leak finder, started as separate processes:
 * audiowmark hides and reads the marks, LAME writes MP3 (THIRD_PARTY.md).
 * Arguments are visible to every user of the machine, so the key travels in a
 * private file, and no shell is ever involved.
 */

export type MarkingFailure = ProgramFailure;

/** Carries the reason only: paths, keys and marks stay out, so it is safe to log. */
export class MarkingError extends Error {
  constructor(readonly reason: MarkingFailure) {
    super(`marking program did not finish: ${reason}`);
    this.name = "MarkingError";
  }
}

export interface MarkingTool {
  /** Writes `input` to `output` with `mark` hidden in it from start to end. */
  add(job: {
    input: string;
    output: string;
    format: MarkedFormat;
    key: string;
    mark: string;
  }): Promise<void>;
  /** Every pattern the key reads from the file. Most, or all, are random. */
  find(job: { input: string; key: string; detectSpeed: boolean }): Promise<string[]>;
  /** The same two for a short mark, in a WAV that holds only the marked windows. */
  addShort(job: { input: string; output: string; key: string; mark: string }): Promise<void>;
  findShort(job: { input: string; key: string }): Promise<string[]>;
  /** The sound of any file audiowmark reads, unchanged, as a WAV with a plain header. */
  decode(input: string): AsyncIterable<Buffer>;
  /** Writes a WAV, from a file or as it is made, to `output` as an MP3. */
  encodeMp3(job: {
    input: string | AsyncIterable<Buffer>;
    output: string;
    kbits: number;
    /** Stops the program early. */
    signal?: AbortSignal;
  }): Promise<void>;
}

export interface MarkingPrograms {
  audiowmark: string;
  lame: string;
}

const ADD_TIMEOUT_MS = 60_000;
/** Finding takes far longer than adding, above all with speed detection. */
const FIND_TIMEOUT_MS = 10 * 60_000;
export const KEY_DIR_PREFIX = "linktrack-mark-";
export const MP3_KBITS = 320;
/**
 * How loud the hidden mark is; audiowmark's default is 10. At 6 a null test of
 * a -10 dB master leaves -51 dB, and the mark is still found after MP3 128 and
 * 96 and AAC 128, and in 30 s clips of the MP3 128 and AAC 128 turned down 3 dB.
 * At 5 it was lost in the MP3 128 of a 30 s clip, at 4 in a quieter 30 s AAC
 * clip (measured 2026-12-19, see docs/marked-downloads.md). The cost: clips under 15 s
 * are found less often than at 10.
 */
export const MARK_STRENGTH = 6;
/**
 * The short form carries 20 bits and a check instead of 128 bits, so it fits
 * in seconds instead of most of a minute, and sound without a mark gives no
 * pattern at all.
 */
const SHORT = ["--short", String(SHORT_MARK_BITS)];
/** The least audiowmark accepts. It reads long files in parts this long, which bounds its memory. */
const CHUNK_MINUTES = "10";

/**
 * At strength 0 nothing is added, which makes audiowmark a decoder for all it
 * reads: every sample of WAV, FLAC and AIFF files came out equal.
 */
export const decodeStep = (audiowmark: string, input: string): Step => ({
  command: audiowmark,
  args: ["add", "--quiet", "--strength", "0", "--test-no-limiter", input, "-", "0"],
});

const markingError = (error: unknown) =>
  error instanceof ProgramError ? new MarkingError(error.reason) : error;

/** Runs the steps, with the reason for a failure as a marking error. */
async function runMarking(
  steps: readonly Step[],
  timeoutMs: number,
  options: { input?: AsyncIterable<Buffer>; signal?: AbortSignal | undefined } = {},
): Promise<void> {
  const { input, signal } = options;
  try {
    await runPipe(steps, timeoutMs, { ...(input && { input }), ...(signal && { signal }) });
  } catch (error) {
    throw markingError(error);
  }
}

async function* readMarking(step: Step, timeoutMs: number): AsyncGenerator<Buffer> {
  try {
    yield* readProgram(step, timeoutMs);
  } catch (error) {
    throw markingError(error);
  }
}

export function createMarkingTool(
  options: MarkingPrograms & { scratchDir?: string; timeoutMs?: number },
): MarkingTool {
  /** A folder only this user can open, holding the key for as long as the work runs. */
  async function withKeyFile<T>(
    key: string,
    work: (files: { keyFile: string; dir: string }) => Promise<T>,
  ): Promise<T> {
    const dir = await mkdtemp(path.join(options.scratchDir ?? tmpdir(), KEY_DIR_PREFIX));
    try {
      const keyFile = path.join(dir, "key");
      await writeFile(keyFile, `key ${key}\n`, { mode: 0o600, flag: "wx" });
      return await work({ keyFile, dir });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  const addStep = (job: {
    input: string;
    output: string;
    keyFile: string;
    mark: string;
    short?: boolean;
  }): Step => ({
    command: options.audiowmark,
    args: [
      "add",
      "--quiet",
      "--key",
      job.keyFile,
      "--strength",
      String(MARK_STRENGTH),
      // Its limiter turns a master that peaks at 0 dB down by about 0.3 dB all
      // through, which is louder than the mark itself in a null test. Without
      // it, only samples the mark pushes past full scale are clipped, by less
      // than the mark's own size.
      "--test-no-limiter",
      ...(job.short ? SHORT : []),
      job.input,
      job.output,
      job.mark,
    ],
  });
  const mp3Step = (input: string, output: string, kbits: number): Step => ({
    command: options.lame,
    args: ["--quiet", "-b", String(kbits), input, output],
  });
  const addTimeoutMs = options.timeoutMs ?? ADD_TIMEOUT_MS;

  /** The answer of `audiowmark get`, through the check of its form. */
  const get = (
    job: { input: string; key: string; args: string[] },
    patternsFrom: (answer: unknown) => string[] | null,
  ) =>
    withKeyFile(job.key, async ({ keyFile, dir }) => {
      const answerFile = path.join(dir, "answer.json");
      const args = ["get", "--quiet", "--key", keyFile, ...job.args, "--json", answerFile];
      await runMarking(
        [{ command: options.audiowmark, args: [...args, job.input] }],
        options.timeoutMs ?? FIND_TIMEOUT_MS,
      );
      const marks = patternsFrom(await readAnswer(answerFile));
      // "No mark" must come from the program, never from a garbled answer.
      if (marks === null) throw new MarkingError("failed");
      return marks;
    });

  return {
    add: ({ input, output, format, key, mark }) =>
      withKeyFile(key, async ({ keyFile }) => {
        const marked = format === "wav" ? output : "-";
        const add = addStep({ input, output: marked, keyFile, mark });
        await runMarking(
          format === "wav" ? [add] : [add, mp3Step("-", output, MP3_KBITS)],
          addTimeoutMs,
        );
      }),

    find: ({ input, key, detectSpeed }) =>
      get(
        {
          input,
          key,
          args: ["--chunk-size", CHUNK_MINUTES, ...(detectSpeed ? ["--detect-speed"] : [])],
        },
        marksFrom,
      ),

    addShort: ({ input, output, key, mark }) =>
      withKeyFile(key, ({ keyFile }) =>
        runMarking([addStep({ input, output, keyFile, mark, short: true })], addTimeoutMs),
      ),

    findShort: ({ input, key }) => get({ input, key, args: SHORT }, shortMarksFrom),

    decode: (input) =>
      readMarking(decodeStep(options.audiowmark, input), options.timeoutMs ?? FIND_TIMEOUT_MS),

    encodeMp3: ({ input, output, kbits, signal }) =>
      typeof input === "string"
        ? runMarking([mp3Step(input, output, kbits)], addTimeoutMs, { signal })
        : runMarking([mp3Step("-", output, kbits)], options.timeoutMs ?? FIND_TIMEOUT_MS, {
            input,
            signal,
          }),
  };
}

async function readAnswer(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/**
 * Both programs, or null when either is missing. Only their presence counts: a
 * program that is there but broken must make downloads fail, not go out
 * unmarked.
 */
export async function findMarkingPrograms(
  searchPath: string | undefined,
): Promise<MarkingPrograms | null> {
  const [audiowmark, lame] = await Promise.all([
    findProgram("audiowmark", searchPath ?? ""),
    findProgram("lame", searchPath ?? ""),
  ]);
  return audiowmark !== null && lame !== null ? { audiowmark, lame } : null;
}

let installed: Promise<MarkingTool | null> | undefined;

/** The server's marking tool; null where downloads go out without marks. */
export function markingTool(): Promise<MarkingTool | null> {
  installed ??= findMarkingPrograms(process.env.PATH).then((programs) =>
    programs === null ? null : createMarkingTool(programs),
  );
  return installed;
}
