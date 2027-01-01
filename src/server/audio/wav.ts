import { open } from "node:fs/promises";
import { SAMPLE_RATES } from "@/server/domain/aiff";
import { readRiffChunks, riffChunkTotal } from "@/server/domain/audio-tags";

/*
 * Plain WAV sound, read and written without another program, so that the
 * samples around a short mark are copied and never recalculated.
 */

export interface PcmFormat {
  sampleRate: number;
  channels: number;
  bits: 16 | 24 | 32;
  float: boolean;
}

export interface WavSound extends PcmFormat {
  /** Where the samples start in the file, and how many bytes of whole frames follow. */
  start: number;
  bytes: number;
}

/** The marking program's own header: RIFF, a 16-byte "fmt " and "data". */
export const PLAIN_HEADER_BYTES = 44;
const PCM = 1;
const FLOAT = 3;
/** The real format then follows in the longer header, at this offset. */
const EXTENSIBLE = 0xfffe;
const SUBFORMAT_AT = 24;
/** Far more than a recording has. */
const MOST_CHANNELS = 32;

export const frameBytes = (format: PcmFormat) => (format.channels * format.bits) / 8;

/** Whether a recording can have this rate and these channels, wherever they are claimed. */
const isPlausible = (sampleRate: number, channels: number) =>
  channels >= 1 &&
  channels <= MOST_CHANNELS &&
  sampleRate >= SAMPLE_RATES.least &&
  sampleRate <= SAMPLE_RATES.most;

function formatFrom(fmt: Buffer): PcmFormat | null {
  if (fmt.length < 16) return null;
  const written = fmt.readUInt16LE(0);
  const tag =
    written === EXTENSIBLE && fmt.length >= SUBFORMAT_AT + 2
      ? fmt.readUInt16LE(SUBFORMAT_AT)
      : written;
  const bits = fmt.readUInt16LE(14);
  const channels = fmt.readUInt16LE(2);
  const sampleRate = fmt.readUInt32LE(4);
  if (tag !== PCM && tag !== FLOAT) return null;
  if (tag === FLOAT ? bits !== 32 : bits !== 16 && bits !== 24 && bits !== 32) return null;
  if (!isPlausible(sampleRate, channels)) return null;
  if (fmt.readUInt16LE(12) !== (channels * bits) / 8) return null;
  return { sampleRate, channels, bits: bits as PcmFormat["bits"], float: tag === FLOAT };
}

/** What a WAV holds and where, or null for anything this cannot read to the sample. */
export async function readWavSound(file: string): Promise<WavSound | null> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const read = async (offset: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    };
    const chunks = await readRiffChunks(size, read);
    const fmt = chunks?.find((chunk) => chunk.id === "fmt ");
    const data = chunks?.find((chunk) => chunk.id === "data");
    if (!fmt || !data) return null;
    const format = formatFrom(await read(fmt.offset + 8, Math.min(fmt.size, 40)));
    if (format === null) return null;
    const bytes = data.size - (data.size % frameBytes(format));
    return bytes > 0 ? { ...format, start: data.offset + 8, bytes } : null;
  } finally {
    await handle.close();
  }
}

/** More chunks than LAME looks through before the sound. */
const CHUNKS_LOOKED_AT = 64;

/**
 * Whether a WAV of any kind names a rate or channels that no recording has.
 * Follows the chunks up to the sound as LAME does, also when they do not add
 * up: it takes the last format it meets.
 */
export async function isImplausibleWav(file: string): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(16);
    let offset = 12;
    for (let count = 0; count < CHUNKS_LOOKED_AT; count += 1) {
      if ((await handle.read(head, 0, 8, offset)).bytesRead < 8) return false;
      const id = head.toString("latin1", 0, 4);
      const size = head.readUInt32LE(4);
      if (id === "data") return false;
      // LAME reads such a length as negative and would go on somewhere else.
      if (size >= 2 ** 31) return true;
      if (id === "fmt ") {
        if ((await handle.read(head, 0, 16, offset + 8)).bytesRead < 16) return false;
        if (!isPlausible(head.readUInt32LE(4), head.readUInt16LE(2))) return true;
      }
      offset += riffChunkTotal(size);
    }
    return false;
  } finally {
    await handle.close();
  }
}

/** The format in the marking program's header, or null when it is not that header. */
export function plainHeaderFormat(header: Buffer): PcmFormat | null {
  const ascii = (from: number) => header.toString("latin1", from, from + 4);
  return header.length === PLAIN_HEADER_BYTES && ascii(0) === "RIFF" && ascii(36) === "data"
    ? formatFrom(header.subarray(20, 36))
    : null;
}

/** How many bytes of sound that header announces. */
export const plainHeaderSoundBytes = (header: Buffer): number => header.readUInt32LE(40);

/** The header in front of `bytes` of sound. */
export function plainHeader(bytes: number, format: PcmFormat): Buffer {
  const header = Buffer.alloc(PLAIN_HEADER_BYTES);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(PLAIN_HEADER_BYTES - 8 + bytes, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(format.float ? FLOAT : PCM, 20);
  header.writeUInt16LE(format.channels, 22);
  header.writeUInt32LE(format.sampleRate, 24);
  header.writeUInt32LE(format.sampleRate * frameBytes(format), 28);
  header.writeUInt16LE(frameBytes(format), 32);
  header.writeUInt16LE(format.bits, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(bytes, 40);
  return header;
}

export const plainWav = (sound: Buffer, format: PcmFormat): Buffer =>
  Buffer.concat([plainHeader(sound.length, format), sound]);

const fullScale = (format: PcmFormat) => (format.float ? 1 : 2 ** (format.bits - 1));

/** The sample at a byte offset, as the number the file holds. */
function rawSample(sound: Buffer, offset: number, format: PcmFormat): number {
  return format.float ? sound.readFloatLE(offset) : sound.readIntLE(offset, format.bits / 8);
}

/** The sample at a byte offset, where 1 is full scale. */
export function sampleAt(sound: Buffer, offset: number, format: PcmFormat): number {
  return rawSample(sound, offset, format) / fullScale(format);
}

const FADE_SECONDS = 0.01;

/**
 * `marked` in place of `original`, faded in and out over 10 ms, so that the
 * change starts from nothing and ends in nothing: no step, so no click.
 */
export function fadedInto(original: Buffer, marked: Buffer, format: PcmFormat): Buffer {
  const out = Buffer.from(marked);
  fadeEnds(out, format, (offset) => rawSample(original, offset, format));
  return out;
}

/** Lets a sound begin and end in silence, in its own memory: it can be a large one. */
export const fadeFromSilence = (sound: Buffer, format: PcmFormat): void =>
  fadeEnds(sound, format, () => 0);

function fadeEnds(sound: Buffer, format: PcmFormat, around: (offset: number) => number): void {
  const bytes = format.bits / 8;
  const size = frameBytes(format);
  const frames = sound.length / size;
  const fade = Math.min(Math.round(FADE_SECONDS * format.sampleRate), Math.floor(frames / 2));
  for (let step = 0; step < fade; step += 1) {
    const weight = 0.5 - 0.5 * Math.cos((Math.PI * (step + 0.5)) / fade);
    for (const frame of [step, frames - 1 - step]) {
      for (let channel = 0; channel < format.channels; channel += 1) {
        const offset = frame * size + channel * bytes;
        const from = around(offset);
        const mixed = from + (rawSample(sound, offset, format) - from) * weight;
        if (format.float) sound.writeFloatLE(mixed, offset);
        else sound.writeIntLE(Math.round(mixed), offset, bytes);
      }
    }
  }
}
