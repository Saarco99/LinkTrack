import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { setPriority } from "node:os";
import path from "node:path";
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

function ended(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    // "error" means it never started; "close" may not follow then.
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
}

/**
 * Runs the steps as one pipe, each reading what the one before it writes.
 * `signal` stops them early, when the worker shuts down.
 */
export async function runPipe(
  steps: readonly Step[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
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
    const pipes = children.slice(1).map((child, index) => {
      const from = children[index]?.stdout;
      // A program that stops reading breaks the pipe; its exit code says why.
      return from && child.stdin ? pipeline(from, child.stdin).catch(() => undefined) : undefined;
    });
    const codes = await exits;
    await Promise.all(pipes);
    if (timedOut) throw new ProgramError("timeout");
    if (signal?.aborted) throw new ProgramError("stopped");
    if (codes.some((code) => code !== 0)) throw new ProgramError("failed");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", killAll);
    killAll();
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
