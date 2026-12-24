/*
 * FLAC and AIFF files made from a plain WAV at test time, so no audio file is
 * ever committed (CLAUDE.md §8). The FLAC writer does the least the format
 * allows (fixed blocks, second-order prediction, one Rice parameter each), and
 * the real decoder in the marks-check image proves its files are right.
 */

interface WavFields {
  channels: number;
  sampleRate: number;
  bits: number;
  sound: Buffer;
}

function wavFields(wav: Buffer): WavFields {
  return {
    channels: wav.readUInt16LE(22),
    sampleRate: wav.readUInt32LE(24),
    bits: wav.readUInt16LE(34),
    sound: wav.subarray(44),
  };
}

/** A sample rate as the 80-bit number AIFF holds. */
function extended(value: number): Buffer {
  const out = Buffer.alloc(10);
  const exponent = Math.floor(Math.log2(value));
  out.writeUInt16BE(16_383 + exponent, 0);
  out.writeBigUInt64BE(BigInt(Math.round(value * 2 ** (52 - exponent))) << 11n, 2);
  return out;
}

export function aiffChunk(id: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, "latin1");
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
}

export function aiffForm(kind: "AIFF" | "AIFC", chunks: readonly Buffer[]): Buffer {
  return aiffChunk("FORM", Buffer.concat([Buffer.from(kind), ...chunks]));
}

export interface AiffOptions {
  /** Makes it an AIFF-C file of this kind; `sowt` turns the samples around. */
  compression?: string;
  /** Extra chunks in front of the sound. */
  before?: readonly Buffer[];
  /** Overrides for fields a damaged file could hold. */
  frames?: number;
  channels?: number;
  bits?: number;
  sampleRate?: Buffer;
}

export function aiffFrom(wav: Buffer, options: AiffOptions = {}): Buffer {
  const { channels, sampleRate, bits, sound } = wavFields(wav);
  const samples = Buffer.from(sound);
  // WAV holds the low byte first, AIFF the high one, but for `sowt`.
  if (options.compression !== "sowt") {
    if (bits === 16) samples.swap16();
    else if (bits === 32) samples.swap32();
    else {
      for (let at = 0; at + 2 < samples.length; at += 3) {
        const low = samples[at] ?? 0;
        samples[at] = samples[at + 2] ?? 0;
        samples[at + 2] = low;
      }
    }
  }
  const comm = Buffer.alloc(18);
  comm.writeUInt16BE(options.channels ?? channels, 0);
  comm.writeUInt32BE(options.frames ?? sound.length / ((channels * bits) / 8), 2);
  comm.writeUInt16BE(options.bits ?? bits, 6);
  (options.sampleRate ?? extended(sampleRate)).copy(comm, 8);
  const named =
    options.compression === undefined
      ? comm
      : Buffer.concat([comm, Buffer.from(options.compression, "latin1"), Buffer.from([0, 0])]);
  return aiffForm(options.compression === undefined ? "AIFF" : "AIFC", [
    ...(options.compression === undefined ? [] : [aiffChunk("FVER", Buffer.alloc(4))]),
    aiffChunk("COMM", named),
    ...(options.before ?? []),
    aiffChunk("SSND", Buffer.concat([Buffer.alloc(8), samples])),
  ]);
}

class BitWriter {
  private readonly bytes: number[] = [];
  private held = 0;
  private count = 0;

  write(value: number, bits: number): void {
    for (let bit = bits - 1; bit >= 0; bit -= 1) {
      this.held = (this.held << 1) | (Math.floor(value / 2 ** bit) & 1);
      this.count += 1;
      if (this.count === 8) {
        this.bytes.push(this.held);
        this.held = 0;
        this.count = 0;
      }
    }
  }

  signed(value: number, bits: number): void {
    this.write(value < 0 ? value + 2 ** bits : value, bits);
  }

  zeros(count: number): void {
    for (let done = 0; done < count; done += 1) this.write(0, 1);
  }

  done(): Buffer {
    while (this.count > 0) this.write(0, 1);
    return Buffer.from(this.bytes);
  }
}

function crc(bytes: Uint8Array, polynomial: number, width: 8 | 16): number {
  const top = 1 << (width - 1);
  let value = 0;
  for (const byte of bytes) {
    value ^= byte << (width - 8);
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & top ? (value << 1) ^ polynomial : value << 1) & (2 ** width - 1);
    }
  }
  return value;
}

/** A frame number the way FLAC writes it, which is how UTF-8 writes a letter. */
function frameNumber(value: number): number[] {
  if (value < 0x80) return [value];
  if (value < 0x800) return [0xc0 | (value >> 6), 0x80 | (value & 63)];
  return [0xe0 | (value >> 12), 0x80 | ((value >> 6) & 63), 0x80 | (value & 63)];
}

const FLAC_BLOCK = 4096;

/** One channel of a block: second-order prediction, or the samples as they are. */
function subframe(out: BitWriter, samples: readonly number[], bits: number): void {
  if (samples.length < 3) {
    out.write(0b0000_0010, 8);
    for (const sample of samples) out.signed(sample, bits);
    return;
  }
  const folded = samples.slice(2).map((sample, index) => {
    const left = sample - 2 * (samples[index + 1] ?? 0) + (samples[index] ?? 0);
    return left < 0 ? -2 * left - 1 : 2 * left;
  });
  const mean = folded.reduce((sum, value) => sum + value, 0) / folded.length;
  const parameter = Math.max(0, Math.min(30, Math.floor(Math.log2(mean + 1))));
  out.write(0b0001_0100, 8);
  out.signed(samples[0] ?? 0, bits);
  out.signed(samples[1] ?? 0, bits);
  // Rice coding with 5-bit parameters, in one partition.
  out.write(0b01_0000, 6);
  out.write(parameter, 5);
  for (const value of folded) {
    out.zeros(Math.floor(value / 2 ** parameter));
    out.write(1, 1);
    out.write(value % 2 ** parameter, parameter);
  }
}

export interface FlacOptions {
  /** Metadata blocks after the first one: their type and content. */
  blocks?: readonly { type: number; data: Buffer }[];
  /** Overrides for fields a damaged file could hold. */
  frames?: number;
}

export function flacFrom(wav: Buffer, options: FlacOptions = {}): Buffer {
  const { channels, sampleRate, bits, sound } = wavFields(wav);
  const bytes = bits / 8;
  const frames = sound.length / (channels * bytes);
  const info = new BitWriter();
  info.write(FLAC_BLOCK, 16);
  info.write(FLAC_BLOCK, 16);
  info.write(0, 24);
  info.write(0, 24);
  info.write(sampleRate, 20);
  info.write(channels - 1, 3);
  info.write(bits - 1, 5);
  info.write(options.frames ?? frames, 36);
  for (let part = 0; part < 4; part += 1) info.write(0, 32); // No checksum of the sound.
  const blocks = [{ type: 0, data: info.done() }, ...(options.blocks ?? [])];
  const parts: Buffer[] = [Buffer.from("fLaC")];
  for (const [index, { type, data }] of blocks.entries()) {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(data.length, 0);
    header[0] = type | (index === blocks.length - 1 ? 0x80 : 0);
    parts.push(header, data);
  }
  for (let first = 0, number = 0; first < frames; first += FLAC_BLOCK, number += 1) {
    const count = Math.min(FLAC_BLOCK, frames - first);
    const header = Buffer.from([
      0xff,
      0xf8,
      0x70, // The number of samples follows in 16 bits; the rate is in the first block.
      ((channels - 1) << 4) | (bits === 16 ? 0b1000 : 0b1100),
      ...frameNumber(number),
      (count - 1) >> 8,
      (count - 1) & 255,
    ]);
    const body = new BitWriter();
    for (let channel = 0; channel < channels; channel += 1) {
      const samples = Array.from({ length: count }, (_, index) =>
        sound.readIntLE(((first + index) * channels + channel) * bytes, bytes),
      );
      subframe(body, samples, bits);
    }
    const frame = Buffer.concat([header, Buffer.from([crc(header, 0x07, 8)]), body.done()]);
    const check = Buffer.alloc(2);
    check.writeUInt16BE(crc(frame, 0x8005, 16));
    parts.push(frame, check);
  }
  return Buffer.concat(parts);
}
