import { open } from "node:fs/promises";
import { leadingId3Size } from "@/server/domain/audio-tags";

/*
 * Where a part of an MP3 lies in its file, at the edges of its frames. No
 * program is needed: a frame lasts 26 ms and can be played without the rest.
 * The first one may miss a few bytes that an encoder kept in the frame before
 * it, which nobody hears. Every frame says how long it is, so the length that
 * an artist's browser once told is never trusted, and a changing bitrate moves
 * nothing.
 */

const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SAMPLE_RATES = [44_100, 48_000, 32_000];

interface Frame {
  bytes: number;
  seconds: number;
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
  const samples = version === 3 ? 1152 : 576;
  return {
    bytes: Math.floor((samples * kbits * 125) / rate) + padding,
    seconds: samples / rate,
    kind: (second << 8) | (third & 0x0c),
  };
}

/**
 * Where a frame begins from `from` on: two in a row, because sound may look
 * like one. With a `kind`, only one like the others of the file.
 */
function nextFrame(data: Buffer, from: number, kind: number | null): number | null {
  for (let at = from; at < data.length; at += 1) {
    const frame = frameAt(data, at);
    if (!frame || (kind !== null && frame.kind !== kind)) continue;
    if (frameAt(data, at + frame.bytes)?.kind === frame.kind) return at;
  }
  return null;
}

/** Encoders begin with a silent frame that says how long the whole file is, which a part is not. */
const isAboutTheFile = (frame: Buffer) =>
  ["Xing", "Info", "VBRI"].some((name) => frame.subarray(0, 64).includes(name));

/** Read at a time. The files can be hundreds of megabytes. */
const WINDOW_BYTES = 256 * 1024;
/** Room for two frames, the longest there are. */
const LOOK_BYTES = 4096;
/** A file with more than this between its frames is broken, or no MP3. */
const MOST_STRAY_BYTES = 2 * 1024 * 1024;

const MOST_TAGS = 8;

/** `end` is the first byte after it. */
export interface FileSpan {
  start: number;
  end: number;
}

/** The seconds from `startSeconds` on, or null when this is no MP3 or ends before them. */
export async function findMp3Part(
  path: string,
  part: { startSeconds: number; seconds: number },
): Promise<(FileSpan & { seconds: number }) | null> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const window = Buffer.alloc(WINDOW_BYTES);
    let data = window.subarray(0, 0);
    let dataAt = 0;
    const read = async (from: number) => {
      const { bytesRead } = await file.read(window, 0, window.length, from);
      data = window.subarray(0, bytesRead);
      dataAt = from;
    };

    let at = 0;
    // Some programs write a tag in front of the one that is there. What is left is stray bytes.
    for (let tags = 0; tags < MOST_TAGS; tags += 1) {
      await read(at);
      const tag = leadingId3Size(data);
      if (tag === 0) break;
      at += tag;
    }
    let kind: number | null = null;
    let stray = 0;
    let passed = 0;
    let begun: { at: number; seconds: number } | null = null;
    let end = 0;
    while (at < size && stray <= MOST_STRAY_BYTES) {
      if (at < dataAt || at + LOOK_BYTES > dataAt + data.length) await read(at);
      const here = at - dataAt;
      const frame: Frame | null = kind === null ? null : frameAt(data, here);
      if (!frame || frame.kind !== kind) {
        // The beginning, or stray bytes between two frames, which players step over.
        const found = nextFrame(data, here, kind);
        // The last bytes of the window may be the first half of a frame.
        const to = found ?? Math.max(here + 1, data.length - LOOK_BYTES);
        stray += to - here;
        at += to - here;
        if (found === null) continue;
        const first = frameAt(data, found)!;
        if (kind === null && isAboutTheFile(data.subarray(found, found + first.bytes))) {
          at += first.bytes;
        }
        kind = first.kind;
        continue;
      }
      if (at + frame.bytes > size) break;
      if (begun === null && passed >= part.startSeconds) begun = { at, seconds: passed };
      if (begun !== null && passed - begun.seconds >= part.seconds) break;
      passed += frame.seconds;
      at += frame.bytes;
      end = at;
    }
    return begun !== null && end > begun.at
      ? { start: begun.at, end, seconds: passed - begun.seconds }
      : null;
  } finally {
    await file.close();
  }
}

/** The bitrate of an MP3 over its whole length, or null when this is none. */
export async function mp3Kbits(path: string): Promise<number | null> {
  const sound = await findMp3Part(path, { startSeconds: 0, seconds: Infinity });
  return sound && ((sound.end - sound.start) * 8) / sound.seconds / 1000;
}
