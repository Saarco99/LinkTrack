import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { setPriority, tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { AudioFormat } from "@/server/domain/audio";
import { marksFrom } from "@/server/domain/leaks/marking";

/*
 * The two programs behind the leak finder, started as separate processes:
 * audiowmark hides and reads the marks, LAME writes MP3 (THIRD_PARTY.md).
 * Arguments are visible to every user of the machine, so the key travels in a
 * private file, and no shell is ever involved.
 */

export type MarkingFailure = "timeout" | "failed";

/** Carries the reason only: paths, keys and marks stay out, so it is safe to log. */
export class MarkingError extends Error {
  constructor(readonly reason: MarkingFailure) {
    super(`marking program did not finish: ${reason}`);
    this.name = "MarkingError";
  }
}

export interface MarkingTool {
  /** Writes `input` to `output` with `mark` hidden in it. */
  add(job: {
    input: string;
    output: string;
    format: AudioFormat;
    key: string;
    mark: string;
  }): Promise<void>;
  /** Every pattern the key reads from the file. Most, or all, are random. */
  find(job: { input: string; key: string; detectSpeed: boolean }): Promise<string[]>;
}

export interface MarkingPrograms {
  audiowmark: string;
  lame: string;
}

const ADD_TIMEOUT_MS = 60_000;
/** Finding takes far longer than adding, above all with speed detection. */
const FIND_TIMEOUT_MS = 10 * 60_000;
/** Work at a lower priority than the web app, which shares the machine. */
const NICENESS = 10;
export const KEY_DIR_PREFIX = "linktrack-mark-";
const MP3_KBITS = "320";
/**
 * How loud the hidden mark is; audiowmark's default is 10. At 6 a null test of
 * a -10 dB master leaves -51 dB, and the mark is still found after MP3 128 and
 * 96 and AAC 128, and in 30 s clips of the MP3 128 and AAC 128 turned down 3 dB.
 * At 5 it was lost in the MP3 128 of a 30 s clip, at 4 in a quieter 30 s AAC
 * clip (measured 2026-12-19, see the design doc). The cost: clips under 15 s
 * are found less often than at 10.
 */
export const MARK_STRENGTH = 6;
/** The least audiowmark accepts. It reads long files in parts this long, which bounds its memory. */
const CHUNK_MINUTES = "10";

interface Step {
  command: string;
  args: string[];
}

function ended(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    // "error" means it never started; "close" may not follow then.
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
}

/** Runs the steps as one pipe, each reading what the one before it writes. */
async function runPipe(steps: readonly Step[], timeoutMs: number): Promise<void> {
  const last = steps.length - 1;
  const children = steps.map((step, index) =>
    spawn(step.command, step.args, {
      // The app's environment holds its secrets; these programs need none of it.
      env: { PATH: process.env.PATH ?? "", LANG: "C", NODE_ENV: process.env.NODE_ENV },
      shell: false,
      stdio: [index === 0 ? "ignore" : "pipe", index === last ? "ignore" : "pipe", "ignore"],
    }),
  );
  for (const child of children) {
    if (child.pid === undefined) continue;
    try {
      setPriority(child.pid, NICENESS);
    } catch {
      // It may have ended already; the priority is a courtesy, not a need.
    }
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    for (const child of children) child.kill("SIGKILL");
  }, timeoutMs);
  try {
    const exits = Promise.all(children.map(ended));
    const pipes = children.slice(1).map((child, index) => {
      const from = children[index]?.stdout;
      // A program that stops reading breaks the pipe; its exit code says why.
      return from && child.stdin ? pipeline(from, child.stdin).catch(() => undefined) : undefined;
    });
    const codes = await exits;
    await Promise.all(pipes);
    if (timedOut) throw new MarkingError("timeout");
    if (codes.some((code) => code !== 0)) throw new MarkingError("failed");
  } finally {
    clearTimeout(timer);
    for (const child of children) child.kill("SIGKILL");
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

  return {
    add: ({ input, output, format, key, mark }) =>
      withKeyFile(key, async ({ keyFile }) => {
        const marked = format === "wav" ? output : "-";
        const add: Step = {
          command: options.audiowmark,
          args: [
            "add",
            "--quiet",
            "--key",
            keyFile,
            "--strength",
            String(MARK_STRENGTH),
            // Its limiter turns a master that peaks at 0 dB down by about
            // 0.3 dB all through, which is louder than the mark itself in a
            // null test. Without it, only samples the mark pushes past full
            // scale are clipped, by less than the mark's own size.
            "--test-no-limiter",
            input,
            marked,
            mark,
          ],
        };
        const encode: Step = {
          command: options.lame,
          args: ["--quiet", "-b", MP3_KBITS, "-", output],
        };
        await runPipe(
          format === "wav" ? [add] : [add, encode],
          options.timeoutMs ?? ADD_TIMEOUT_MS,
        );
      }),

    find: ({ input, key, detectSpeed }) =>
      withKeyFile(key, async ({ keyFile, dir }) => {
        const answerFile = path.join(dir, "answer.json");
        await runPipe(
          [
            {
              command: options.audiowmark,
              args: [
                "get",
                "--quiet",
                "--key",
                keyFile,
                "--chunk-size",
                CHUNK_MINUTES,
                ...(detectSpeed ? ["--detect-speed"] : []),
                "--json",
                answerFile,
                input,
              ],
            },
          ],
          options.timeoutMs ?? FIND_TIMEOUT_MS,
        );
        const marks = marksFrom(await readAnswer(answerFile));
        // "No mark" must come from the program, never from a garbled answer.
        if (marks === null) throw new MarkingError("failed");
        return marks;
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

async function findProgram(name: string, searchPath: string): Promise<string | null> {
  for (const dir of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      await access(file, constants.X_OK);
      return file;
    } catch {
      // Not in this folder.
    }
  }
  return null;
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
