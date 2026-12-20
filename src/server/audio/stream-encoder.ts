import { findProgram, runPipe } from "./programs";

/*
 * The lighter copy that listening pages stream instead of an uploaded WAV:
 * an MP3 at LAME's highest constant bitrate, about a quarter of a 16-bit WAV
 * and a seventh of a 24-bit one. Bandwidth is the main running cost of a small
 * server; downloads still give the original.
 */

export const STREAM_KBITS = 320;
/**
 * A 6-minute WAV takes about 15 s on one core (measured 2026-12-19); the
 * largest upload, 300 MB, about five times that. A slow, shared core gets room
 * to spare.
 */
const ENCODE_TIMEOUT_MS = 15 * 60_000;

export interface StreamEncoder {
  /** Writes an MP3 of the WAV at `input` to `output`; `signal` stops it early. */
  encode(job: { input: string; output: string; signal?: AbortSignal }): Promise<void>;
}

export function createStreamEncoder(options: { lame: string; timeoutMs?: number }): StreamEncoder {
  return {
    encode: ({ input, output, signal }) =>
      runPipe(
        [
          {
            command: options.lame,
            // No ReplayGain analysis: nothing reads it, and it costs time.
            args: ["--quiet", "-b", String(STREAM_KBITS), "--noreplaygain", input, output],
          },
        ],
        options.timeoutMs ?? ENCODE_TIMEOUT_MS,
        signal ? { signal } : {},
      ),
  };
}

/** LAME on `searchPath`, or null: then the original file is streamed. */
export async function findStreamEncoder(
  searchPath: string | undefined,
): Promise<StreamEncoder | null> {
  const lame = await findProgram("lame", searchPath ?? "");
  return lame === null ? null : createStreamEncoder({ lame });
}
