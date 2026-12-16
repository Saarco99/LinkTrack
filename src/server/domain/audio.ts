import { z } from "zod";

/*
 * Uploaded audio: WAV and MP3, the two formats DJs send. The waveform is
 * computed in the artist's browser while uploading (Web Audio API decodes
 * both), so the server needs no audio tools; these rules check what arrives.
 */

export const AUDIO_FORMATS = ["wav", "mp3"] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];

export const AUDIO_CONTENT_TYPES: Record<AudioFormat, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
};

export const LEGACY_WAVEFORM_PEAK_COUNT = 800;

export const audioLimits = {
  // A 10-minute 24-bit 48 kHz stereo WAV is about 173 MB.
  maxBytes: 300 * 1024 * 1024,
  maxDurationMs: 3 * 60 * 60 * 1000,
  peaks: 4096,
} as const;

/**
 * The format from the file's first bytes, never from its name or the
 * browser's type: a renamed file must not be stored as audio.
 */
export function sniffAudioFormat(head: Uint8Array): AudioFormat | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...head.subarray(start, end));
  if (head.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "wav";
  if (head.length >= 3 && ascii(0, 3) === "ID3") return "mp3";
  // An MPEG audio frame header starts with 11 set bits; layer bits 01 = Layer III.
  const [first = 0, second = 0] = head;
  if (head.length >= 2 && first === 0xff && (second & 0xe0) === 0xe0 && (second & 0x06) === 0x02) {
    return "mp3";
  }
  return null;
}

/** What the browser sends after decoding the file. */
const peakValues = z.array(z.number().min(0).max(1));
export const waveformSchema = z.object({
  peaks: z.union([
    peakValues.length(LEGACY_WAVEFORM_PEAK_COUNT),
    peakValues.length(audioLimits.peaks),
  ]),
  durationMs: z.number().int().min(1).max(audioLimits.maxDurationMs),
});
export type Waveform = z.infer<typeof waveformSchema>;

/**
 * Peaks from decoded channels: the loudest sample in each of `count` equal
 * slices, scaled so the loudest slice is 1. Rounded to keep the stored JSON
 * small. Pure, so the browser and the tests share it.
 */
export function computePeaks(channels: readonly Float32Array[], count: number): number[] {
  const length = channels[0]?.length ?? 0;
  const peaks = new Array<number>(count).fill(0);
  if (length === 0) return peaks;
  for (let slice = 0; slice < count; slice += 1) {
    const start = Math.floor((slice * length) / count);
    const end = Math.max(start + 1, Math.floor(((slice + 1) * length) / count));
    let max = 0;
    for (const channel of channels) {
      for (let index = start; index < end && index < length; index += 1) {
        const value = Math.abs(channel[index] ?? 0);
        if (value > max) max = value;
      }
    }
    peaks[slice] = max;
  }
  const loudest = Math.max(...peaks);
  return loudest === 0 ? peaks : peaks.map((peak) => Math.round((peak / loudest) * 1000) / 1000);
}

/** "3:07", or "1:02:07" past an hour. */
export function formatPlayTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, "0");
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/**
 * Bar heights for a waveform drawn `count` bars wide: the loudest peak in
 * each bar's share. Without peaks (not computed yet, or audio from a link),
 * a flat line keeps the player usable as a seek bar.
 */
export function barHeights(peaks: readonly number[] | null, count: number): number[] {
  const bars = Math.max(0, Math.floor(count));
  if (peaks === null || peaks.length === 0) return new Array<number>(bars).fill(0.12);
  return Array.from({ length: bars }, (_, bar) => {
    const start = Math.floor((bar * peaks.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * peaks.length) / bars));
    let max = 0;
    for (let index = start; index < end; index += 1) max = Math.max(max, peaks[index] ?? 0);
    // A gentle curve keeps quiet passages visible without flattening loud peaks.
    return Math.max(0.04, Math.sqrt(max));
  });
}
