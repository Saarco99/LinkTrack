import { audioLimits, levelsOf, type Waveform } from "./audio";

/*
 * The waveform straight from plain samples as they go by, so that nothing
 * needs the whole sound in memory. The browser reads WAV and AIFF files this
 * way; the worker reads what it unpacks for the stream copy.
 */

export interface PcmLayout {
  channels: number;
  sampleRate: number;
  bits: number;
  float: boolean;
  bigEndian: boolean;
}

/** Reads part of a file; fewer bytes than asked for at its end. */
export type ReadPart = (offset: number, length: number) => Promise<Uint8Array>;

export const PIECE_BYTES = 1024 * 1024;

type ReadSample = (view: DataView, offset: number) => number;

function sampleReader({ bits, float, bigEndian }: PcmLayout): ReadSample | null {
  const little = !bigEndian;
  if (float) return bits === 32 ? (view, offset) => view.getFloat32(offset, little) : null;
  if (bits === 16) return (view, offset) => view.getInt16(offset, little) / 0x8000;
  if (bits === 32) return (view, offset) => view.getInt32(offset, little) / 0x80000000;
  if (bits !== 24) return null;
  return little
    ? (view, offset) => (view.getUint16(offset, true) | (view.getInt8(offset + 2) << 16)) / 0x800000
    : (view, offset) => ((view.getInt8(offset) << 16) | view.getUint16(offset + 1)) / 0x800000;
}

export interface WaveformMeter {
  /** The next samples, cut anywhere. */
  push(bytes: Uint8Array): void;
  /** Null when fewer samples came than were announced. */
  finish(): Waveform | null;
}

/** Null for sound this cannot read, or too short to draw. */
export function createWaveformMeter(layout: PcmLayout, frames: number): WaveformMeter | null {
  const { channels, sampleRate, bits } = layout;
  const slices = audioLimits.peaks;
  const sample = sampleReader(layout);
  if (!sample || channels < 1 || sampleRate < 1 || frames < slices) return null;
  const sampleBytes = bits / 8;
  const frameBytes = channels * sampleBytes;

  // The same slices as computeLevels, filled as the sound goes by.
  const endOf = (slice: number) => Math.floor(((slice + 1) * frames) / slices);
  const energy: number[] = [];
  let sum = 0;
  let start = 0;
  let end = endOf(0);
  let frame = 0;
  /** A frame that was cut in two between pieces. */
  let rest = new Uint8Array(0);

  const measure = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.min(Math.floor(bytes.byteLength / frameBytes), frames - frame);
    for (let index = 0; index < count; index += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const value = sample(view, index * frameBytes + channel * sampleBytes);
        sum += value * value;
      }
      frame += 1;
      if (frame === end) {
        energy.push(Math.sqrt(sum / ((end - start) * channels)));
        sum = 0;
        start = end;
        end = endOf(energy.length);
      }
    }
  };

  return {
    push(bytes) {
      let from = 0;
      if (rest.length > 0) {
        from = Math.min(frameBytes - rest.length, bytes.length);
        const joined = new Uint8Array(rest.length + from);
        joined.set(rest);
        joined.set(bytes.subarray(0, from), rest.length);
        rest = joined;
        if (rest.length < frameBytes) return;
        measure(rest);
      }
      const whole = Math.floor((bytes.length - from) / frameBytes) * frameBytes;
      measure(bytes.subarray(from, from + whole));
      rest = bytes.slice(from + whole);
    },
    finish: () =>
      frame < frames
        ? null
        : {
            peaks: levelsOf(energy),
            durationMs: Math.max(1, Math.round((frames / sampleRate) * 1000)),
          },
  };
}

/** The waveform of plain samples in a file, read a piece at a time. */
export async function pcmLevels(
  sound: { layout: PcmLayout; start: number; frames: number },
  read: ReadPart,
): Promise<Waveform | null> {
  const meter = createWaveformMeter(sound.layout, sound.frames);
  if (!meter) return null;
  const { channels, bits } = sound.layout;
  const end = sound.start + sound.frames * channels * (bits / 8);
  for (let offset = sound.start; offset < end; offset += PIECE_BYTES) {
    const length = Math.min(PIECE_BYTES, end - offset);
    const bytes = await read(offset, length);
    if (bytes.byteLength < length) return null;
    meter.push(bytes);
  }
  return meter.finish();
}
