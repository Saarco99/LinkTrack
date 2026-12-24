import type { Waveform } from "./audio";
import { readRiffChunks } from "./audio-tags";
import { pcmLevels, type ReadPart } from "./pcm-levels";

/*
 * The waveform of a WAV straight from its samples, a piece at a time. The
 * browser's own decoder needs the whole file and its decoded copy in memory
 * (over 400 MB for a 200 MB file), which closes the tab on a phone, and an
 * upload with it.
 */

const PCM = 1;
const FLOAT = 3;
/** The real format is then in the extension, two bytes at offset 24. */
const EXTENSIBLE = 0xfffe;

/**
 * Null for anything but a whole, plain PCM or float WAV: the caller then
 * leaves the file to the browser's decoder.
 */
export async function wavLevels(fileSize: number, read: ReadPart): Promise<Waveform | null> {
  const chunks = await readRiffChunks(fileSize, read);
  const format = chunks?.find((chunk) => chunk.id === "fmt ");
  const data = chunks?.find((chunk) => chunk.id === "data");
  if (!format || !data || format.size < 16) return null;

  const bytes = await read(format.offset + 8, Math.min(format.size, 40));
  const fields = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let tag = fields.getUint16(0, true);
  if (tag === EXTENSIBLE) {
    if (fields.byteLength < 26) return null;
    tag = fields.getUint16(24, true);
  }
  const channels = fields.getUint16(2, true);
  const sampleRate = fields.getUint32(4, true);
  const frameBytes = fields.getUint16(12, true);
  const bits = fields.getUint16(14, true);
  if ((tag !== PCM && tag !== FLOAT) || channels === 0 || frameBytes !== channels * (bits / 8)) {
    return null;
  }
  return pcmLevels(
    {
      layout: { channels, sampleRate, bits, float: tag === FLOAT, bigEndian: false },
      start: data.offset + 8,
      frames: Math.floor(data.size / frameBytes),
    },
    read,
  );
}
