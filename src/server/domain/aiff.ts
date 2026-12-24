import type { Waveform } from "./audio";
import { pcmLevels, type PcmLayout, type ReadPart } from "./pcm-levels";

/*
 * AIFF and AIFF-C, as far as LinkTrack needs them: where the sound is and what
 * its samples look like. Every number in the file may be a lie, so each is
 * checked against the file's real size before anything is read.
 */

/**
 * `unsupported`: whole, as far as can be told, but of a kind LinkTrack cannot
 * play, such as compressed AIFF-C. `damaged`: broken or cut short.
 */
export type SoundProblem = "unsupported" | "damaged";

export type AiffSound =
  | {
      ok: true;
      layout: PcmLayout;
      /** Where the samples start in the file. */
      start: number;
      frames: number;
    }
  | { ok: false; problem: SoundProblem };

/** The most channels LAME can turn into an MP3. */
export const MAX_CHANNELS = 2;
/** All tried with audiowmark and LAME; 384 kHz is the most any studio uses. */
export const SAMPLE_RATES = { least: 8000, most: 384_000 } as const;

/** A real file has a handful of chunks; the cap keeps a crafted one cheap. */
const MAX_CHUNKS = 256;
const COMM_BYTES = 18;

/** The kinds of AIFF-C that hold plain samples, and the depths each may have. */
const PLAIN_KINDS: Readonly<
  Record<string, { bits: readonly number[]; float?: true; littleEndian?: true }>
> = {
  NONE: { bits: [16, 24, 32] },
  twos: { bits: [16, 24, 32] },
  sowt: { bits: [16, 24, 32], littleEndian: true },
  in24: { bits: [24] },
  in32: { bits: [32] },
  fl32: { bits: [32], float: true },
  FL32: { bits: [32], float: true },
};

const ascii = (bytes: Uint8Array, from: number) =>
  String.fromCharCode(...bytes.subarray(from, from + 4));
const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** AIFF writes the sample rate as an 80-bit number; 0 for one that makes no sense. */
function readRate(view: DataView, offset: number): number {
  const exponent = view.getUint16(offset);
  if (exponent >= 0x7fff) return 0; // Endless, no number at all, or below zero.
  const mantissa = view.getUint32(offset + 2) * 2 ** 32 + view.getUint32(offset + 6);
  return Math.round(mantissa * 2 ** (exponent - 16_383 - 63));
}

interface Fields {
  layout: PcmLayout;
  frames: number;
}

/** What the COMM chunk says; null when it is a kind LinkTrack cannot play. */
function readFields(bytes: Uint8Array, isCompressedKind: boolean): Fields | null {
  const view = viewOf(bytes);
  const kind = isCompressedKind ? ascii(bytes, COMM_BYTES) : "NONE";
  const plain = Object.hasOwn(PLAIN_KINDS, kind) ? PLAIN_KINDS[kind] : undefined;
  const channels = view.getUint16(0);
  const frames = view.getUint32(2);
  const bits = view.getUint16(6);
  const sampleRate = readRate(view, 8);
  if (
    !plain?.bits.includes(bits) ||
    channels < 1 ||
    channels > MAX_CHANNELS ||
    sampleRate < SAMPLE_RATES.least ||
    sampleRate > SAMPLE_RATES.most
  ) {
    return null;
  }
  return {
    layout: {
      channels,
      sampleRate,
      bits,
      float: plain.float ?? false,
      bigEndian: !plain.littleEndian,
    },
    frames,
  };
}

export async function readAiffSound(fileSize: number, read: ReadPart): Promise<AiffSound> {
  const damaged: AiffSound = { ok: false, problem: "damaged" };
  const form = await read(0, 12);
  if (form.byteLength < 12 || ascii(form, 0) !== "FORM") return damaged;
  const kind = ascii(form, 8);
  if (kind !== "AIFF" && kind !== "AIFC") return damaged;

  let fields: Fields | null = null;
  let sound: { offset: number; size: number } | null = null;
  let offset = 12;
  for (let count = 0; count < MAX_CHUNKS && !(fields && sound); count += 1) {
    const header = await read(offset, 8);
    if (header.byteLength < 8) return damaged;
    const id = ascii(header, 0);
    const size = viewOf(header).getUint32(4);
    if (offset + 8 + size > fileSize) return damaged;
    if (id === "COMM" && !fields) {
      const least = kind === "AIFC" ? COMM_BYTES + 4 : COMM_BYTES;
      if (size < least) return damaged;
      const bytes = await read(offset + 8, least);
      if (bytes.byteLength < least) return damaged;
      fields = readFields(bytes, kind === "AIFC");
      if (!fields) return { ok: false, problem: "unsupported" };
    } else if (id === "SSND" && !sound) {
      sound = { offset: offset + 8, size };
    }
    offset += 8 + size + (size % 2);
  }
  if (!fields || !sound || sound.size < 8) return damaged;

  // The samples may start later, for tapes that needed their blocks aligned.
  const skipped = 8 + viewOf(await read(sound.offset, 4)).getUint32(0);
  const { layout, frames } = fields;
  const soundBytes = frames * layout.channels * (layout.bits / 8);
  if (frames === 0 || skipped + soundBytes > sound.size) return damaged;
  return { ok: true, layout, start: sound.offset + skipped, frames };
}

/** The waveform of an AIFF, read a piece at a time; null when it cannot be read. */
export async function aiffLevels(fileSize: number, read: ReadPart): Promise<Waveform | null> {
  const sound = await readAiffSound(fileSize, read);
  return sound.ok ? pcmLevels(sound, read) : null;
}
