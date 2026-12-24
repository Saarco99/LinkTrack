import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { setPriority } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/*
 * Starting the audio programs (audiowmark, LAME) as separate processes. No
 * shell is ever involved, so nothing in a file name can become a command.
 */

export type ProgramFailure = "timeout" | "stopped" | "failed";

/** Carries the reason only: paths, keys and marks stay out, so it is safe to log. */
export class ProgramError extends Error {
  constructor(readonly reason: ProgramFailure) {
    super(`audio program did not finish: ${reason}`);
    this.name = "ProgramError";
  }
}

export interface Step {
  command: string;
  args: string[];
}

/** Work at a lower priority than the web app, which shares the machine. */
const NICENESS = 10;

type Piping = "ignore" | "pipe";

function start({ command, args }: Step, stdin: Piping, stdout: Piping): ChildProcess {
  const child = spawn(command, args, {
    // The app's environment holds its secrets; these programs need none of it.
    env: { PATH: process.env.PATH ?? "", LANG: "C", NODE_ENV: process.env.NODE_ENV },
    shell: false,
    stdio: [stdin, stdout, "ignore"],
  });
  if (child.pid !== undefined) {
    try {
      setPriority(child.pid, NICENESS);
    } catch {
      // It may have ended already; the priority is a courtesy, not a need.
    }
  }
  return child;
}

function ended(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    // "error" means it never started; "close" may not follow then.
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
}

/**
 * Runs the steps as one pipe, each reading what the one before it writes.
 * `input` feeds the first one; when it breaks, its own error is the reason.
 * `signal` stops them early, when the worker shuts down.
 */
export async function runPipe(
  steps: readonly Step[],
  timeoutMs: number,
  options: { signal?: AbortSignal; input?: AsyncIterable<Buffer> } = {},
): Promise<void> {
  const { signal, input } = options;
  const last = steps.length - 1;
  const children = steps.map((step, index) =>
    start(step, index === 0 && !input ? "ignore" : "pipe", index === last ? "ignore" : "pipe"),
  );

  let timedOut = false;
  let inputError: unknown;
  const killAll = () => {
    for (const child of children) child.kill("SIGKILL");
  };
  const timer = setTimeout(() => {
    timedOut = true;
    killAll();
  }, timeoutMs);
  if (signal?.aborted) killAll();
  signal?.addEventListener("abort", killAll, { once: true });
  try {
    const exits = Promise.all(children.map(ended));
    const first = children[0]?.stdin;
    // Half the sound must never pass for a finished file.
    const watched = async function* (sound: AsyncIterable<Buffer>) {
      try {
        yield* sound;
      } catch (error) {
        inputError = error;
        killAll();
      }
    };
    const feeding =
      input && first
        ? pipeline(Readable.from(watched(input), { objectMode: false }), first).catch(
            // The program stopped reading; its exit code says why.
            () => undefined,
          )
        : undefined;
    const pipes = children.slice(1).map((child, index) => {
      const from = children[index]?.stdout;
      // A program that stops reading breaks the pipe; its exit code says why.
      return from && child.stdin ? pipeline(from, child.stdin).catch(() => undefined) : undefined;
    });
    const codes = await exits;
    await Promise.all(pipes);
    // Only after a good end: once a program is gone, the input may still wait
    // for a next piece that its own reader stops only when this returns.
    if (codes.every((code) => code === 0)) await feeding;
    if (timedOut) throw new ProgramError("timeout");
    if (signal?.aborted) throw new ProgramError("stopped");
    if (inputError !== undefined) throw inputError;
    if (codes.some((code) => code !== 0)) throw new ProgramError("failed");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", killAll);
    killAll();
  }
}

/**
 * What a program writes to its output, piece by piece. Throws after the last
 * piece when the program failed; stops the program when nobody reads on.
 * `signal` stops it even while its next piece is still awaited.
 */
export async function* readProgram(
  step: Step,
  timeoutMs: number,
  signal?: AbortSignal,
): AsyncGenerator<Buffer> {
  const child = start(step, "ignore", "pipe");
  const exit = ended(child);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, timeoutMs);
  const stop = () => child.kill("SIGKILL");
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    if (child.stdout) for await (const chunk of child.stdout) yield chunk as Buffer;
    const code = await exit;
    if (timedOut) throw new ProgramError("timeout");
    if (code !== 0) throw new ProgramError("failed");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    stop();
  }
}

/** The program's full path in the first folder of `searchPath` that has it, or null. */
export async function findProgram(name: string, searchPath: string): Promise<string | null> {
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
