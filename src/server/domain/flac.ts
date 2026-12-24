import { MAX_CHANNELS, SAMPLE_RATES, type SoundProblem } from "./aiff";
import type { ReadPart } from "./pcm-levels";

/*
 * What a FLAC file says about itself, and whether all of it is there. The
 * sound is unpacked elsewhere (audiowmark on the server, the browser for the
 * waveform); this only decides, cheaply, whether a file is worth keeping.
 */

export interface FlacInfo {
  channels: number;
  sampleRate: number;
  bits: number;
  frames: number;
  /** Where the first block of sound starts in the file. */
  soundStart: number;
  /** The fewest and most samples in a block, but for the last. */
  leastBlock: number;
  mostBlock: number;
}

/** The size of its sound once unpacked, as the file tells it. */
export const unpackedBytes = ({ frames, channels, bits }: FlacInfo) =>
  frames * channels * (bits / 8);

export type FlacResult = { ok: true; info: FlacInfo } | { ok: false; problem: SoundProblem };

const INFO_BYTES = 34;
const LAST_BLOCK = 0x80;
/** Tags, pictures, seek points: a real file has a handful. */
const MAX_BLOCKS = 256;
/** The depths audiowmark's FLAC reader takes, but for 8 bits, which no master has. */
const DEPTHS = [16, 24];
/** The least the format allows. */
const LEAST_BLOCK = 16;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Each block of sound starts with 14 set bits, a zero, and one that says how blocks count. */
const startsBlock = (bytes: Uint8Array, at: number) =>
  bytes[at] === 0xff && ((bytes[at + 1] ?? 0) & 0xfe) === 0xf8;

/** `start` skips a tag of another kind in front, which some programs write. */
export async function readFlacInfo(
  fileSize: number,
  read: ReadPart,
  start = 0,
): Promise<FlacResult> {
  const damaged: FlacResult = { ok: false, problem: "damaged" };
  const head = await read(start, 8 + INFO_BYTES);
  if (head.byteLength < 8 + INFO_BYTES) return damaged;
  const view = viewOf(head);
  if (view.getUint32(0) !== 0x664c6143) return damaged; // "fLaC"
  if (((head[4] ?? 0) & 0x7f) !== 0 || (view.getUint32(4) & 0xffffff) !== INFO_BYTES) {
    return damaged;
  }
  const leastBlock = view.getUint16(8);
  const mostBlock = view.getUint16(10);
  const packed = view.getUint32(18);
  const sampleRate = packed >>> 12;
  const channels = ((packed >>> 9) & 7) + 1;
  const bits = ((packed >>> 4) & 31) + 1;
  const frames = (packed & 15) * 2 ** 32 + view.getUint32(22);
  if (leastBlock < LEAST_BLOCK || mostBlock < leastBlock) return damaged;
  if (
    channels > MAX_CHANNELS ||
    !DEPTHS.includes(bits) ||
    sampleRate < SAMPLE_RATES.least ||
    sampleRate > SAMPLE_RATES.most
  ) {
    return { ok: false, problem: "unsupported" };
  }
  // 0 stands for "not known": the program that wrote it was stopped.
  if (frames === 0) return damaged;

  let offset = start + 8 + INFO_BYTES;
  let last = ((head[4] ?? 0) & LAST_BLOCK) !== 0;
  for (let count = 0; !last; count += 1) {
    const header = await read(offset, 4);
    if (count === MAX_BLOCKS || header.byteLength < 4) return damaged;
    last = ((header[0] ?? 0) & LAST_BLOCK) !== 0;
    offset += 4 + (viewOf(header).getUint32(0) & 0xffffff);
    if (offset >= fileSize) return damaged;
  }
  if (!startsBlock(await read(offset, 2), 0)) return damaged;
  return {
    ok: true,
    info: {
      channels,
      sampleRate,
      bits,
      frames,
      soundStart: offset,
      leastBlock,
      mostBlock,
    },
  };
}

function crcTable(polynomial: number, width: 8 | 16): Uint16Array {
  const top = 1 << (width - 1);
  return Uint16Array.from({ length: 256 }, (_, byte) => {
    let value = byte << (width - 8);
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & top ? (value << 1) ^ polynomial : value << 1;
    }
    return value & (2 ** width - 1);
  });
}
const CRC8 = crcTable(0x07, 8);
const CRC16 = crcTable(0x8005, 16);

interface BlockHeader {
  /** The number of the block, or of its first sample when blocks differ in size. */
  number: number;
  countsSamples: boolean;
  samples: number;
}

/** The header of a block of sound, or null when its own checksum says it is none. */
function readBlockHeader(bytes: Uint8Array, at: number): BlockHeader | null {
  if (!startsBlock(bytes, at)) return null;
  const sizeCode = (bytes[at + 2] ?? 0) >> 4;
  const rateCode = (bytes[at + 2] ?? 0) & 15;
  const first = bytes[at + 4] ?? 0xff;
  // The number is written the way UTF-8 writes a letter, in up to 7 bytes.
  const length = first < 0x80 ? 1 : Math.clz32(~(first << 24));
  if (sizeCode === 0 || rateCode === 15 || length > 7 || (first >= 0x80 && length < 2)) {
    return null;
  }
  let number = length === 1 ? first : first & (0x7f >> length);
  for (let index = 1; index < length; index += 1) {
    number = number * 64 + ((bytes[at + 4 + index] ?? 0) & 63);
  }
  let end = at + 4 + length;
  let samples: number;
  if (sizeCode === 1) samples = 192;
  else if (sizeCode <= 5) samples = 576 << (sizeCode - 2);
  else if (sizeCode >= 8) samples = 256 << (sizeCode - 8);
  else if (sizeCode === 6) {
    samples = (bytes[end] ?? 0) + 1;
    end += 1;
  } else {
    samples = (bytes[end] ?? 0) * 256 + (bytes[end + 1] ?? 0) + 1;
    end += 2;
  }
  if (rateCode === 12) end += 1;
  else if (rateCode > 12) end += 2;
  if (end >= bytes.length) return null;
  let check = 0;
  for (let index = at; index < end; index += 1) check = CRC8[check ^ (bytes[index] ?? 0)] ?? 0;
  if (check !== bytes[end]) return null;
  return { number, countsSamples: ((bytes[at + 1] ?? 0) & 1) === 1, samples };
}

/** What other programs add behind the sound. */
const TRAILING_TAGS = ["TAG", "APETAGEX", "ID3"].map((tag) => new TextEncoder().encode(tag));
/** Room for such tags behind the last block. */
const TRAILING_BYTES = 64 * 1024;

const startsTag = (bytes: Uint8Array, at: number) =>
  TRAILING_TAGS.some((tag) => tag.every((letter, index) => bytes[at + index] === letter));

/** The checksum after one more byte that is zero. */
const shifted = (check: number) => ((check << 8) & 0xffff) ^ (CRC16[check >> 8] ?? 0);

/** What a byte adds to the checksum when `weight` is what its lowest bit adds. */
function weighed(byte: number, weight: number): number {
  let sum = 0;
  let part = weight;
  for (let rest = byte; rest > 0; rest >>= 1) {
    if (rest & 1) sum ^= part;
    part = (part << 1) ^ (part & 0x8000 ? 0x18005 : 0);
  }
  return sum;
}

/**
 * Whether the last block the file promises is there, whole. That tells a file
 * whose upload or export stopped halfway without unpacking it.
 *
 * Any bytes can look like the start of the last block, and in a real file a
 * few do. All of them are tried, in one pass from the end of the file, so the
 * work is bounded by the bytes read (half a megabyte at most) and no real file
 * is refused for having too many. A checksum adds up its bytes, each weighed
 * by its distance from the end. So the checksum of a block that ends early,
 * where a tag starts, is zero exactly when the sums from both places to the
 * end of the file are the same.
 */
export async function flacIsWhole(
  fileSize: number,
  read: ReadPart,
  info: FlacInfo,
): Promise<boolean> {
  // A block never takes more room than its samples do unpacked, and a little.
  const largest = info.mostBlock * info.channels * ((info.bits + 1) / 8) + 256;
  const from = Math.max(info.soundStart, fileSize - Math.ceil(largest) - TRAILING_BYTES);
  const tail = await read(from, fileSize - from);
  /** The sums from every place where the sound may end to the end of the file. */
  const ends = new Set([0]);
  let sum = 0;
  let weight = shifted(1 << 8);
  for (let at = tail.length - 1; at >= 0; at -= 1) {
    sum ^= weighed(tail[at] ?? 0, weight);
    weight = shifted(weight);
    if (startsTag(tail, at)) ends.add(sum);
    // The checksum of a whole block, its own two bytes included, is zero.
    if (!ends.has(sum)) continue;
    const header = readBlockHeader(tail, at);
    if (!header) continue;
    const firstSample = header.countsSamples ? header.number : header.number * info.leastBlock;
    if (firstSample + header.samples === info.frames) return true;
  }
  return false;
}
