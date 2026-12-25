import { findProgram, runPipe } from "./programs";

/*
 * An uploaded WAV or AIFF kept as FLAC takes 26 to 60 % less room (measured
 * 2026-12-25, issue #147). FLAC holds the same samples; with the file's other
 * parts kept as well (tags, cue points), unpacking gives the same bytes.
 */

/** Level 8 saves 1.5 % more at best and takes two to three times as long. */
const LEVEL = "-5";
/** The largest upload, 300 MB, packs in seconds; a slow, shared core gets room to spare. */
const PACK_TIMEOUT_MS = 10 * 60_000;
/** Someone is waiting for a download. */
const UNPACK_TIMEOUT_MS = 60_000;

const SHARED = [
  "--silent",
  "--force",
  // Also makes unpacking give back the kind of file that went in, WAV or AIFF.
  "--keep-foreign-metadata",
  // A copy is deleted by its age, so it must not take over the upload's.
  "--no-preserve-modtime",
];

interface Job {
  input: string;
  output: string;
  signal?: AbortSignal;
}

export interface FlacPacker {
  /** Fails for files FLAC cannot hold whole, such as 32-bit float. */
  pack(job: Job): Promise<void>;
  unpack(job: Job): Promise<void>;
}

export function createFlacPacker(flac: string): FlacPacker {
  const run = ({ input, output, signal }: Job, how: string, timeoutMs: number) =>
    runPipe([{ command: flac, args: [...SHARED, how, "-o", output, "--", input] }], timeoutMs, {
      signal,
    });
  return {
    pack: (job) => run(job, LEVEL, PACK_TIMEOUT_MS),
    unpack: (job) => run(job, "--decode", UNPACK_TIMEOUT_MS),
  };
}

export async function findFlacPacker(searchPath: string | undefined): Promise<FlacPacker | null> {
  const flac = await findProgram("flac", searchPath ?? "");
  return flac === null ? null : createFlacPacker(flac);
}

let installed: Promise<FlacPacker | null> | undefined;

/** This server's own packer, looked for once; null without the program. */
export function flacPacker(): Promise<FlacPacker | null> {
  installed ??= findFlacPacker(process.env.PATH);
  return installed;
}
