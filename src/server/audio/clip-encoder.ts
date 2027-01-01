import { decodeStep } from "./marking-tool";
import { findProgram, ProgramError, readProgram, runPipe } from "./programs";
import { POOL_KBITS } from "./stream-encoder";
import {
  fadeFromSilence,
  frameBytes,
  PLAIN_HEADER_BYTES,
  plainHeader,
  plainHeaderFormat,
  plainHeaderSoundBytes,
} from "./wav";

/*
 * The short of a pool track as a small MP3 of its own (ADR-0008, section
 * 2), so that the feed starts it at once. It is cut from the upload and not
 * from the lighter copy, which would be made into an MP3 a second time.
 */

/**
 * As the full track it goes on to: nobody hears the sound get worse at that
 * step. Browsers load a short whole before they play it, and at 192 kbit/s, as
 * it was at first, that took half as long again.
 */
export const CLIP_KBITS = POOL_KBITS;

/** The end of a long file is read all the same, on a slow, shared core. */
const TIMEOUT_MS = 5 * 60_000;
/** 45 seconds at 384 kHz with 32 bits in stereo, and some room. LAME takes no more channels. */
const MAX_BYTES = 140 * 1024 ** 2;

export interface ClipEncoder {
  /** Writes `seconds` of any uploaded file, from `startSeconds` on, to `output`. */
  encode(job: {
    input: string;
    output: string;
    startSeconds: number;
    seconds: number;
    signal?: AbortSignal;
  }): Promise<void>;
}

/**
 * That part of a WAV as it is unpacked, as a WAV of its own that begins and
 * ends in silence. A part past the end moves forward to the last seconds.
 * Fails when the sound breaks off before the part is whole. The part is in
 * memory only once: the worker has little, and some parts are large.
 */
export async function cutOut(
  wav: AsyncIterable<Buffer>,
  part: { startSeconds: number; seconds: number },
): Promise<Buffer> {
  let head: Buffer | null = Buffer.alloc(0);
  let format = null;
  let skip = 0;
  let missing = 0;
  let clip = Buffer.alloc(0);
  for await (const piece of wav) {
    let sound = piece;
    if (head !== null) {
      head = Buffer.concat([head, piece]);
      if (head.length < PLAIN_HEADER_BYTES) continue;
      const header = head.subarray(0, PLAIN_HEADER_BYTES);
      format = plainHeaderFormat(header);
      if (format === null) break;
      const size = frameBytes(format);
      const frames = Math.floor(plainHeaderSoundBytes(header) / size);
      const wanted = Math.min(frames, Math.round(part.seconds * format.sampleRate));
      const start = Math.min(frames - wanted, Math.round(part.startSeconds * format.sampleRate));
      skip = start * size;
      missing = wanted * size;
      if (missing === 0 || missing > MAX_BYTES) throw new ProgramError("failed");
      clip = Buffer.alloc(PLAIN_HEADER_BYTES + missing);
      plainHeader(missing, format).copy(clip);
      sound = head.subarray(PLAIN_HEADER_BYTES);
      head = null;
    }
    const skipped = Math.min(skip, sound.length);
    skip -= skipped;
    const taken = sound.subarray(skipped, skipped + missing);
    taken.copy(clip, clip.length - missing);
    missing -= taken.length;
    if (missing === 0) break;
  }
  if (format === null || missing > 0) throw new ProgramError("failed");
  fadeFromSilence(clip.subarray(PLAIN_HEADER_BYTES), format);
  return clip;
}

export function createClipEncoder(programs: { audiowmark: string; lame: string }): ClipEncoder {
  return {
    async encode({ input, output, startSeconds, seconds, signal }) {
      const unpacked = readProgram(decodeStep(programs.audiowmark, input), TIMEOUT_MS, signal);
      const clip = await cutOut(unpacked, { startSeconds, seconds });
      async function* sound() {
        yield clip;
      }
      const args = ["--quiet", "-b", String(CLIP_KBITS), "--noreplaygain", "-", output];
      await runPipe([{ command: programs.lame, args }], TIMEOUT_MS, { signal, input: sound() });
    },
  };
}

/** An encoder with the programs on `searchPath`, or null without both of them. */
export async function findClipEncoder(searchPath: string | undefined): Promise<ClipEncoder | null> {
  const [lame, audiowmark] = await Promise.all([
    findProgram("lame", searchPath ?? ""),
    findProgram("audiowmark", searchPath ?? ""),
  ]);
  return lame === null || audiowmark === null ? null : createClipEncoder({ lame, audiowmark });
}
