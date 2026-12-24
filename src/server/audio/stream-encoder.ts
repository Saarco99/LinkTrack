import type { AudioFormat, Waveform } from "@/server/domain/audio";
import { createWaveformMeter, type WaveformMeter } from "@/server/domain/pcm-levels";
import { decodeStep } from "./marking-tool";
import { findProgram, ProgramError, readProgram, runPipe } from "./programs";
import { frameBytes, PLAIN_HEADER_BYTES, plainHeaderFormat, plainHeaderSoundBytes } from "./wav";

/*
 * The lighter copy that listening pages stream instead of an upload: an MP3
 * at LAME's highest constant bitrate, about a quarter of a 16-bit WAV and a
 * seventh of a 24-bit one. Bandwidth is the main running cost of a small
 * server; downloads never give this copy.
 */

export const STREAM_KBITS = 320;
/**
 * A 6-minute WAV takes about 15 s on one core (measured 2026-12-19); the
 * largest upload, 300 MB, about five times that. A slow, shared core gets room
 * to spare.
 */
const ENCODE_TIMEOUT_MS = 15 * 60_000;

export interface StreamEncoder {
  /** What it can make a copy of. MP3 uploads are light already. */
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

export function createStreamEncoder(options: {
  lame: string;
  /** Unpacks FLAC and AIFF; without it only WAV files get a copy. */
  audiowmark?: string | null;
  timeoutMs?: number;
}): StreamEncoder {
  const { audiowmark = null, timeoutMs = ENCODE_TIMEOUT_MS } = options;
  const lame = (input: string, output: string) => ({
    command: options.lame,
    // No ReplayGain analysis: nothing reads it, and it costs time.
    args: ["--quiet", "-b", String(STREAM_KBITS), "--noreplaygain", input, output],
  });
  return {
    formats: audiowmark === null ? ["wav"] : ["wav", "flac", "aiff"],
    async encode({ input, format, output, signal }) {
      const stop = signal ? { signal } : {};
      if (format === "wav") {
        await runPipe([lame(input, output)], timeoutMs, stop);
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
        await runPipe([lame("-", output)], timeoutMs, { ...stop, input: sound });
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
): Promise<StreamEncoder | null> {
  const [lame, audiowmark] = await Promise.all([
    findProgram("lame", searchPath ?? ""),
    findProgram("audiowmark", searchPath ?? ""),
  ]);
  return lame === null ? null : createStreamEncoder({ lame, audiowmark });
}
