import { open, type FileHandle } from "node:fs/promises";
import { leadingId3Size } from "@/server/domain/audio-tags";

/*
 * A part of an MP3, cut at the edges of its frames. No program is needed: a
 * frame lasts 26 ms and can be played without the rest. The first one may miss
 * a few bytes that an encoder kept in the frame before it, which nobody hears.
 */

const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SAMPLE_RATES = [44_100, 48_000, 32_000];

interface Frame {
  bytes: number;
  bytesPerSecond: number;
  /** The same in every frame of a file. */
  kind: number;
}

/** The frame of an MPEG layer III file that begins at `at`, or null. */
function frameAt(data: Buffer, at: number): Frame | null {
  if (at + 4 > data.length) return null;
  const [sync, second, third] = [data[at]!, data[at + 1]!, data[at + 2]!];
  // Eleven bits set, then the version, and layer III.
  if (sync !== 0xff || (second & 0xe6) !== 0xe2) return null;
  const version = (second >> 3) & 3;
  const kbits = BITRATES[version === 3 ? 1 : 2][third >> 4];
  const fullRate = SAMPLE_RATES[(third >> 2) & 3];
  if (version === 1 || !kbits || !fullRate) return null;
  const rate = version === 3 ? fullRate : fullRate / (version === 2 ? 2 : 4);
  const padding = (third >> 1) & 1;
  const bytesPerSecond = kbits * 125;
  return {
    bytes: Math.floor(((version === 3 ? 144 : 72) * kbits * 1000) / rate) + padding,
    bytesPerSecond,
    kind: (second << 8) | (third & 0x0c),
  };
}

/** Where the first whole frame begins: two in a row, because sound may look like one. */
function firstFrame(data: Buffer): number | null {
  for (let at = 0; at < data.length; at += 1) {
    const frame = frameAt(data, at);
    if (frame && frameAt(data, at + frame.bytes)?.kind === frame.kind) return at;
  }
  return null;
}

/** Encoders begin with a silent frame that says how long the whole file is, which a part is not. */
const isAboutTheFile = (frame: Buffer) =>
  ["Xing", "Info"].some((name) => frame.subarray(0, 64).includes(name));

type Part = Buffer<ArrayBuffer>;

async function read(file: FileHandle, from: number, length: number): Promise<Part> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, from);
  return buffer.subarray(0, bytesRead);
}

/** Room for the first frames, and to find the next edge. */
const LOOK_BYTES = 16_384;

/**
 * The seconds from `startSeconds` on, or null when this is no such file.
 * `durationMs` finds the place in a file of changing bitrate; without it, the
 * first frame speaks for all of them.
 */
export async function cutMp3(
  path: string,
  part: { startSeconds: number; seconds: number },
  durationMs: number | null,
): Promise<Part | null> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const tag = leadingId3Size(await read(file, 0, 10));
    const head = await read(file, tag, LOOK_BYTES);
    const first = firstFrame(head);
    if (first === null) return null;
    const soundFrom = tag + first;
    const bytesPerSecond = durationMs
      ? (size - soundFrom) / (durationMs / 1000)
      : frameAt(head, first)!.bytesPerSecond;
    const wanted = Math.ceil(part.seconds * bytesPerSecond);
    const data = await read(
      file,
      soundFrom + Math.floor(part.startSeconds * bytesPerSecond),
      Math.min(size, wanted + LOOK_BYTES),
    );
    let from = firstFrame(data);
    if (from === null) return null;
    const opening = frameAt(data, from)!;
    if (isAboutTheFile(data.subarray(from, from + opening.bytes))) from += opening.bytes;
    let to = from;
    for (let frame = frameAt(data, to); frame && to - from < wanted; frame = frameAt(data, to)) {
      if (frame.kind !== opening.kind || to + frame.bytes > data.length) break;
      to += frame.bytes;
    }
    return to > from ? data.subarray(from, to) : null;
  } finally {
    await file.close();
  }
}
