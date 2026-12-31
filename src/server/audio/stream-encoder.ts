import { stat } from "node:fs/promises";
import type { AudioFormat, Waveform } from "@/server/domain/audio";
import { createWaveformMeter, type WaveformMeter } from "@/server/domain/pcm-levels";
import { decodeStep } from "./marking-tool";
import { findProgram, ProgramError, readProgram, runPipe } from "./programs";
import {
  frameBytes,
  isImplausibleWav,
  PLAIN_HEADER_BYTES,
  plainHeaderFormat,
  plainHeaderSoundBytes,
} from "./wav";

/*
 * The lighter copy that listening pages stream instead of an upload: an MP3
 * at LAME's highest constant bitrate, about a quarter of a 16-bit WAV and a
 * seventh of a 24-bit one. Bandwidth is the main running cost of a small
 * server; downloads never give this copy. The track pool has one of its own,
 * which is lighter still.
 */

export const STREAM_KBITS = 320;
/** Full tracks in the pool (ADR-0008, section 8): browsers load a minute of an MP3 before it sounds. */
export const POOL_KBITS = 128;
/**
 * A 6-minute WAV takes about 15 s on one core (measured 2026-12-19); the
 * largest upload, 300 MB, about five times that. A slow, shared core gets room
 * to spare.
 */
const ENCODE_TIMEOUT_MS = 15 * 60_000;

/**
 * How many times its upload a copy may be. An 8-bit WAV's can be a quarter
 * larger. A quiet voice packs so well as FLAC that its copy came to 2.4 times
 * (measured 2026-12-24); only near silence goes over four.
 */
const maxCopyRatio = (format: AudioFormat) => (format === "flac" ? 4 : 2);
const COPY_HEADROOM_BYTES = 1_000_000;
const WATCH_MS = 500;

export interface StreamEncoder {
  /** What listening pages need a copy of, and it can make. MP3 uploads are light already. */
  formats: readonly AudioFormat[];
  /**
   * Writes an MP3 of the file at `input` to `output`; `signal` stops it early.
   * Gives the waveform of a file it had to unpack, which a browser may not
   * have been able to read; null for the rest.
   */
  encode(job: {
    input: string;
    format: AudioFormat;
    output: string;
    signal?: AbortSignal;
  }): Promise<Waveform | null>;
}

/**
 * Passes on a WAV as it is unpacked and measures its waveform on the way.
 * Fails when less sound came than its header promised: the file is broken
 * somewhere, and half a track must never pass for a whole one.
 */
async function* measured(
  wav: AsyncIterable<Buffer>,
  done: (waveform: Waveform | null) => void,
): AsyncGenerator<Buffer> {
  let head = Buffer.alloc(0);
  let missing: number | null = null;
  let meter: WaveformMeter | null = null;
  for await (const chunk of wav) {
    if (missing !== null) {
      missing -= chunk.length;
      meter?.push(chunk);
    } else {
      head = Buffer.concat([head, chunk]);
      if (head.length < PLAIN_HEADER_BYTES) continue;
      const header = head.subarray(0, PLAIN_HEADER_BYTES);
      const format = plainHeaderFormat(header);
      if (format === null) throw new ProgramError("failed");
      const soundBytes = plainHeaderSoundBytes(header);
      const sound = head.subarray(PLAIN_HEADER_BYTES);
      missing = soundBytes - sound.length;
      meter = createWaveformMeter(
        { ...format, bigEndian: false },
        Math.floor(soundBytes / frameBytes(format)),
      );
      meter?.push(sound);
      yield head;
      continue;
    }
    yield chunk;
  }
  if (missing === null || missing > 0) throw new ProgramError("failed");
  done(meter?.finish() ?? null);
}

/** Runs `make`, which writes `output`, and fails once that is far larger than `input`. */
async function keptSmall(
  { input, output, ratio }: { input: string; output: string; ratio: number },
  signal: AbortSignal | undefined,
  make: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const limit = (await stat(input)).size * ratio + COPY_HEADROOM_BYTES;
  const tooLarge = new AbortController();
  const check = async () => {
    if ((await stat(output)).size > limit) tooLarge.abort();
  };
  // Not there yet at first.
  const watch = setInterval(() => void check().catch(() => undefined), WATCH_MS);
  try {
    await make(AbortSignal.any([tooLarge.signal, ...(signal ? [signal] : [])]));
    // A short one can be finished before the first look.
    await check();
  } catch (error) {
    if (!tooLarge.signal.aborted) throw error;
  } finally {
    clearInterval(watch);
  }
  if (tooLarge.signal.aborted) throw new ProgramError("failed");
}

export function createStreamEncoder(options: {
  lame: string;
  /** Unpacks FLAC, AIFF and MP3; without it only WAV files get a copy. */
  audiowmark?: string | null;
  kbits?: number;
  timeoutMs?: number;
}): StreamEncoder {
  const { audiowmark = null, kbits = STREAM_KBITS, timeoutMs = ENCODE_TIMEOUT_MS } = options;
  const lame = (input: string, output: string) => ({
    command: options.lame,
    // No ReplayGain analysis: nothing reads it, and it costs time.
    args: ["--quiet", "-b", String(kbits), "--noreplaygain", input, output],
  });
  return {
    formats: audiowmark === null ? ["wav"] : ["wav", "flac", "aiff"],
    async encode({ input, format, output, signal }) {
      const files = { input, output, ratio: maxCopyRatio(format) };
      if (format === "wav") {
        if (await isImplausibleWav(input)) throw new ProgramError("failed");
        await keptSmall(files, signal, (stop) =>
          runPipe([lame(input, output)], timeoutMs, { signal: stop }),
        );
        return null;
      }
      if (audiowmark === null) throw new ProgramError("failed");
      let waveform: Waveform | null = null;
      const ended = new AbortController();
      // Straight from one program into the other: nothing unpacked is stored.
      const unpacked = readProgram(decodeStep(audiowmark, input), timeoutMs, ended.signal);
      const sound = measured(unpacked, (drawn) => {
        waveform = drawn;
      });
      try {
        await keptSmall(files, signal, (stop) =>
          runPipe([lame("-", output)], timeoutMs, { signal: stop, input: sound }),
        );
      } finally {
        // LAME may have gone first; nothing reads the other program's sound then.
        ended.abort();
      }
      return waveform;
    },
  };
}

/** An encoder with the programs on `searchPath`, or null without LAME. */
export async function findStreamEncoder(
  searchPath: string | undefined,
  kbits?: number,
): Promise<StreamEncoder | null> {
  const [lame, audiowmark] = await Promise.all([
    findProgram("lame", searchPath ?? ""),
    findProgram("audiowmark", searchPath ?? ""),
  ]);
  return lame === null ? null : createStreamEncoder({ lame, audiowmark, kbits });
}
