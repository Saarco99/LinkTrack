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

/*
 * Waveforms stored before loudness levels kept the loudest sample of each
 * slice. On a mastered track that is near full scale everywhere, so those
 * waveforms draw as one solid block. Their lengths tell them apart.
 */
export const LEGACY_WAVEFORM_PEAK_COUNTS = [800, 4096] as const;

export const audioLimits = {
  // A 10-minute 24-bit 48 kHz stereo WAV is about 173 MB.
  maxBytes: 300 * 1024 * 1024,
  maxDurationMs: 3 * 60 * 60 * 1000,
  /** Loudness levels per track: finer than any player draws, small as JSON. */
  peaks: 2048,
} as const;

/** True for a waveform stored in an older format, which looks flat on loud tracks. */
export function isLegacyWaveform(peaks: readonly number[]): boolean {
  return peaks.length !== audioLimits.peaks;
}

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
    peakValues.length(audioLimits.peaks),
    ...LEGACY_WAVEFORM_PEAK_COUNTS.map((count) => peakValues.length(count)),
  ]),
  durationMs: z.number().int().min(1).max(audioLimits.maxDurationMs),
});
export type Waveform = z.infer<typeof waveformSchema>;

/** The share of slices treated as the track's quietest level: intros, gaps, fades. */
const FLOOR_PERCENTILE = 0.02;
/** Above 1, loud passages keep their height while the dips between beats stand out. */
const CONTRAST = 1.6;
/** Even silence keeps a sliver, so the waveform still reads as one track. */
const MIN_LEVEL = 0.1;

/**
 * Loudness levels from decoded channels, like the waveforms on SoundCloud:
 * the average energy (RMS) of each of `count` equal slices rather than its
 * loudest sample, so kicks, breaks and drops show even on a track mastered
 * near 0 dB. The range between the quietest slices and the loudest one is
 * then stretched to fill the height. Rounded to keep the stored JSON small.
 * Pure, so the browser and the tests share it.
 */
export function computeLevels(channels: readonly Float32Array[], count: number): number[] {
  const length = channels[0]?.length ?? 0;
  const energy = new Array<number>(count).fill(0);
  if (length === 0 || channels.length === 0) return energy;
  for (let slice = 0; slice < count; slice += 1) {
    const start = Math.floor((slice * length) / count);
    const end = Math.min(length, Math.max(start + 1, Math.floor(((slice + 1) * length) / count)));
    let sum = 0;
    for (const channel of channels) {
      for (let index = start; index < end; index += 1) {
        const value = channel[index] ?? 0;
        sum += value * value;
      }
    }
    energy[slice] = Math.sqrt(sum / ((end - start) * channels.length));
  }
  const loudest = Math.max(...energy);
  if (loudest === 0) return energy;
  const sorted = [...energy].sort((a, b) => a - b);
  const floor = (sorted[Math.floor(sorted.length * FLOOR_PERCENTILE)] ?? 0) / loudest;
  return energy.map((value) => {
    const stretched = floor >= 1 ? 1 : Math.max(0, (value / loudest - floor) / (1 - floor));
    const level = MIN_LEVEL + (1 - MIN_LEVEL) * stretched ** CONTRAST;
    return Math.round(level * 1000) / 1000;
  });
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
 * Bar heights for a waveform drawn `count` bars wide. A bar mixes the
 * loudest and the average level of its share: the loudest alone fills
 * every bar on a busy track, the average alone smooths the beats away.
 * Older peak waveforms keep a gentle curve that lifts quiet passages.
 * Without peaks (not computed yet, or audio from a link), a flat line keeps
 * the player usable as a seek bar.
 */
export function barHeights(peaks: readonly number[] | null, count: number): number[] {
  const bars = Math.max(0, Math.floor(count));
  if (peaks === null || peaks.length === 0) return new Array<number>(bars).fill(0.12);
  const legacy = isLegacyWaveform(peaks);
  return Array.from({ length: bars }, (_, bar) => {
    const start = Math.floor((bar * peaks.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * peaks.length) / bars));
    let max = 0;
    let sum = 0;
    for (let index = start; index < end; index += 1) {
      const value = peaks[index] ?? 0;
      max = Math.max(max, value);
      sum += value;
    }
    if (legacy) return Math.max(0.04, Math.sqrt(max));
    return Math.max(0.04, (max + sum / (end - start)) / 2);
  });
}
