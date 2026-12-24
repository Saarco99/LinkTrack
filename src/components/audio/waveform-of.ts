import { audioLimits, computeLevels, sniffAudioFormat, type Waveform } from "@/server/domain/audio";
import { aiffLevels } from "@/server/domain/aiff";
import { readFlacInfo } from "@/server/domain/flac";
import type { ReadPart } from "@/server/domain/pcm-levels";
import { wavLevels } from "@/server/domain/wav-levels";

/** Whether the browser may unpack the whole FLAC at once, at 4 bytes a sample. */
async function fitsBrowser(fileSize: number, read: ReadPart): Promise<boolean> {
  const flac = await readFlacInfo(fileSize, read);
  return flac.ok && flac.info.frames * flac.info.channels * 4 <= audioLimits.maxBrowserSoundBytes;
}

/**
 * Draws a file's waveform in the browser, so an upload shows it at once. A WAV
 * or AIFF is read in small pieces; an MP3, a FLAC that is not too long, and a
 * WAV of a rarer kind go through the browser's decoder. Null when it cannot be
 * read: the upload counts all the same, and the worker draws a FLAC or AIFF.
 */
export async function waveformOf(file: Blob): Promise<Waveform | null> {
  const read: ReadPart = async (offset, length) =>
    new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  try {
    const format = sniffAudioFormat(await read(0, 12));
    // Few browsers have a decoder for AIFF, and the server takes no other kind.
    if (format === "aiff") return await aiffLevels(file.size, read);
    if (format === "flac" && !(await fitsBrowser(file.size, read))) return null;
    const levels = format === "wav" ? await wavLevels(file.size, read) : null;
    if (levels) return levels;
    const context = new OfflineAudioContext(1, 1, 44_100);
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
      buffer.getChannelData(index),
    );
    return {
      peaks: computeLevels(channels, audioLimits.peaks),
      durationMs: Math.max(1, Math.round(buffer.duration * 1000)),
    };
  } catch {
    return null;
  }
}
