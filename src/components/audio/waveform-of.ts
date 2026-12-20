import { audioLimits, computeLevels, type Waveform } from "@/server/domain/audio";
import { wavLevels } from "@/server/domain/wav-levels";

/**
 * Draws a file's waveform in the browser, so the server needs no audio tools.
 * A WAV is read in small pieces; an MP3, and a WAV of a rarer kind, goes
 * through the browser's decoder. Null when it cannot be read either way: the
 * upload counts all the same.
 */
export async function waveformOf(file: Blob): Promise<Waveform | null> {
  try {
    const levels = await wavLevels(
      file.size,
      async (offset, length) =>
        new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    );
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
