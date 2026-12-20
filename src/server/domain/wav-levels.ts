import { audioLimits, levelsOf, type Waveform } from "./audio";
import { readRiffChunks } from "./audio-tags";

/*
 * The waveform of a WAV straight from its samples, a piece at a time. The
 * browser's own decoder needs the whole file and its decoded copy in memory
 * (over 400 MB for a 200 MB file), which closes the tab on a phone, and an
 * upload with it.
 */

const PIECE_BYTES = 1024 * 1024;
const PCM = 1;
const FLOAT = 3;
/** The real format is then in the extension, two bytes at offset 24. */
const EXTENSIBLE = 0xfffe;

type ReadSample = (view: DataView, offset: number) => number;

const PCM_SAMPLES: Record<number, ReadSample> = {
  16: (view, offset) => view.getInt16(offset, true) / 0x8000,
  24: (view, offset) =>
    (view.getUint16(offset, true) | (view.getInt8(offset + 2) << 16)) / 0x800000,
  32: (view, offset) => view.getInt32(offset, true) / 0x80000000,
};
const FLOAT_SAMPLES: Record<number, ReadSample> = {
  32: (view, offset) => view.getFloat32(offset, true),
};

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * Null for anything but a whole, plain PCM or float WAV: the caller then
 * leaves the file to the browser's decoder.
 */
export async function wavLevels(
  fileSize: number,
  read: (offset: number, length: number) => Promise<Uint8Array>,
): Promise<Waveform | null> {
  const chunks = await readRiffChunks(fileSize, read);
  const format = chunks?.find((chunk) => chunk.id === "fmt ");
  const data = chunks?.find((chunk) => chunk.id === "data");
  if (!format || !data || format.size < 16) return null;

  const fields = viewOf(await read(format.offset + 8, Math.min(format.size, 40)));
  let tag = fields.getUint16(0, true);
  if (tag === EXTENSIBLE) {
    if (fields.byteLength < 26) return null;
    tag = fields.getUint16(24, true);
  }
  const channels = fields.getUint16(2, true);
  const sampleRate = fields.getUint32(4, true);
  const frameBytes = fields.getUint16(12, true);
  const bits = fields.getUint16(14, true);
  const sample = tag === PCM ? PCM_SAMPLES[bits] : tag === FLOAT ? FLOAT_SAMPLES[bits] : undefined;
  const sampleBytes = bits / 8;
  if (!sample || channels === 0 || sampleRate === 0 || frameBytes !== channels * sampleBytes) {
    return null;
  }
  const frames = Math.floor(data.size / frameBytes);
  const slices = audioLimits.peaks;
  if (frames < slices) return null;

  // The same slices as computeLevels, filled as the file goes by.
  const endOf = (slice: number) => Math.floor(((slice + 1) * frames) / slices);
  const energy: number[] = [];
  let sum = 0;
  let start = 0;
  let end = endOf(0);
  const pieceFrames = Math.max(1, Math.floor(PIECE_BYTES / frameBytes));
  for (let first = 0; first < frames; first += pieceFrames) {
    const count = Math.min(pieceFrames, frames - first);
    const bytes = await read(data.offset + 8 + first * frameBytes, count * frameBytes);
    if (bytes.byteLength < count * frameBytes) return null;
    const view = viewOf(bytes);
    for (let frame = 0; frame < count; frame += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const value = sample(view, frame * frameBytes + channel * sampleBytes);
        sum += value * value;
      }
      if (first + frame + 1 === end) {
        energy.push(Math.sqrt(sum / ((end - start) * channels)));
        sum = 0;
        start = end;
        end = endOf(energy.length);
      }
    }
  }
  return {
    peaks: levelsOf(energy),
    durationMs: Math.max(1, Math.round((frames / sampleRate) * 1000)),
  };
}
