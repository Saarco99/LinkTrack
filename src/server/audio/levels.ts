import { LEVELS_PER_SECOND, type SoundLevels } from "@/server/domain/leaks/windows";
import { frameBytes, sampleAt, type PcmFormat } from "./wav";

/** Where the marking program hides its mark, in Hz (its FFT bands 20 to 100). */
const MARK_RANGE = { from: 861, to: 4307 };
/** The two filters in a row that make one steep, even filter (Butterworth, 4th order). */
const STAGES = [0.541, 1.307];

/** One filter's numbers: b0, b1, b2, a1, a2. */
type Filter = readonly [number, number, number, number, number];

function filterOf(kind: "above" | "below", hz: number, q: number, sampleRate: number): Filter {
  // A slow file may not reach that high; everything it has is then inside.
  const turn = 2 * Math.PI * Math.min(hz / sampleRate, 0.45);
  const alpha = Math.sin(turn) / (2 * q);
  const cos = Math.cos(turn);
  const a0 = 1 + alpha;
  const edge = kind === "above" ? (1 + cos) / 2 : (1 - cos) / 2;
  const middle = kind === "above" ? -(1 + cos) : 1 - cos;
  return [edge / a0, middle / a0, edge / a0, (-2 * cos) / a0, (1 - alpha) / a0];
}

/** Runs sound through one filter in place; `memory` holds its two values between calls. */
function run([b0, b1, b2, a1, a2]: Filter, sound: Float64Array, memory: Float64Array): void {
  let first = memory[0] ?? 0;
  let second = memory[1] ?? 0;
  for (let index = 0; index < sound.length; index += 1) {
    const value = sound[index] ?? 0;
    const out = b0 * value + first;
    first = b1 * value - a1 * out + second;
    second = b2 * value - a2 * out;
    sound[index] = out;
  }
  memory[0] = first;
  memory[1] = second;
}

/** One channel of whole frames, where 1 is full scale. */
function channelOf(sound: Buffer, channel: number, format: PcmFormat): Float64Array {
  const size = frameBytes(format);
  const samples = new Float64Array(sound.length / size);
  const view = new DataView(sound.buffer, sound.byteOffset, sound.length);
  let offset = (channel * format.bits) / 8;
  // The reading is the slowest part of listening through a track, so the
  // usual depths are read without a call for every sample's size.
  if (format.bits === 16) {
    for (let index = 0; index < samples.length; index += 1, offset += size) {
      samples[index] = view.getInt16(offset, true) / 2 ** 15;
    }
  } else if (format.bits === 24) {
    for (let index = 0; index < samples.length; index += 1, offset += size) {
      samples[index] = (view.getInt16(offset + 1, true) * 256 + view.getUint8(offset)) / 2 ** 23;
    }
  } else {
    for (let index = 0; index < samples.length; index += 1, offset += size) {
      samples[index] = sampleAt(sound, offset, format);
    }
  }
  return samples;
}

export interface LevelMeter {
  push(sound: Buffer): void;
  finish(): SoundLevels & { frames: number };
}

/**
 * Measures loudness while the sound streams by, in slices of 50 ms, so a long
 * mix never has to fit in memory.
 */
export function createLevelMeter(format: PcmFormat): LevelMeter {
  const { channels, sampleRate } = format;
  const size = frameBytes(format);
  const filters = STAGES.flatMap((q) => [
    filterOf("above", MARK_RANGE.from, q, sampleRate),
    filterOf("below", MARK_RANGE.to, q, sampleRate),
  ]);
  const memories = Array.from({ length: channels }, () => filters.map(() => new Float64Array(2)));
  const loudness: number[] = [];
  const midrange: number[] = [];
  let rest = Buffer.alloc(0);
  let frames = 0;

  const sliceEnd = (slice: number) => Math.ceil(((slice + 1) * sampleRate) / LEVELS_PER_SECOND);

  /** Adds the power of `sound`, which starts at the frame `frames`, to its slices. */
  function addPower(sound: Float64Array, sums: number[]): void {
    let slice = Math.floor((frames * LEVELS_PER_SECOND) / sampleRate);
    let index = 0;
    while (index < sound.length) {
      const end = Math.min(sound.length, sliceEnd(slice) - frames);
      let sum = 0;
      for (; index < end; index += 1) sum += (sound[index] ?? 0) ** 2;
      sums[slice] = (sums[slice] ?? 0) + sum;
      slice += 1;
    }
  }

  return {
    push(chunk) {
      const joined = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
      const whole = joined.length - (joined.length % size);
      const sound = joined.subarray(0, whole);
      for (const [channel, memory] of memories.entries()) {
        const samples = channelOf(sound, channel, format);
        addPower(samples, loudness);
        for (const [index, filter] of filters.entries()) {
          run(filter, samples, memory[index] ?? new Float64Array(2));
        }
        addPower(samples, midrange);
      }
      frames += whole / size;
      rest = Buffer.from(joined.subarray(whole));
    },
    finish() {
      // A last slice that was cut short would look quieter than it is.
      const slices = Math.floor((frames * LEVELS_PER_SECOND) / sampleRate);
      const average = (sums: number[]) =>
        Float64Array.from({ length: slices }, (_, slice) => {
          const start = slice === 0 ? 0 : sliceEnd(slice - 1);
          return (sums[slice] ?? 0) / ((sliceEnd(slice) - start) * channels);
        });
      return { loudness: average(loudness), midrange: average(midrange), frames };
    },
  };
}
