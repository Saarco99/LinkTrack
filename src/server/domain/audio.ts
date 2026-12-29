/*
 * Uploaded audio: WAV, MP3, FLAC and AIFF. The waveform is computed in the
 * artist's browser while uploading, or by the worker where the browser cannot;
 * these rules check what arrives.
 */

export const AUDIO_FORMATS = ["wav", "mp3", "flac", "aiff"] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];

export const AUDIO_CONTENT_TYPES: Record<AudioFormat, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  aiff: "audio/aiff",
};

/** The format of a stored upload; the database allows no other type. */
export function audioFormatOf(contentType: string): AudioFormat {
  return AUDIO_FORMATS.find((format) => AUDIO_CONTENT_TYPES[format] === contentType) ?? "wav";
}

const FILE_ENDINGS = ["wav", "mp3", "flac", "aif", "aiff", "aifc"];
/** What browsers and systems call them; the file's own bytes decide on the server. */
const BROWSER_TYPES = [
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/flac",
  "audio/x-flac",
  "audio/aiff",
  "audio/x-aiff",
];
/** For a file field: what the artist can pick. */
export const AUDIO_ACCEPT = [...FILE_ENDINGS.map((ending) => `.${ending}`), ...BROWSER_TYPES].join(
  ",",
);

/** A first guess from the name and the browser's type, before anything is sent. */
export function looksLikeAudio(file: { name: string; type: string }): boolean {
  const ending = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  return (
    (file.name.includes(".") && FILE_ENDINGS.includes(ending)) || BROWSER_TYPES.includes(file.type)
  );
}

/*
 * Older waveforms, told apart by their length: 800 and 4,096 kept the loudest
 * sample of each slice, which on a mastered track is near full scale
 * everywhere and draws one solid block; 2,048 held linear loudness, too flat
 * on a heavily compressed master. The track page redraws them in the current
 * format.
 */
export const LEGACY_WAVEFORM_PEAK_COUNTS = [800, 2048, 4096] as const;

export const audioLimits = {
  // A 10-minute 24-bit 48 kHz stereo WAV is about 173 MB.
  maxBytes: 300 * 1024 * 1024,
  maxDurationMs: 3 * 60 * 60 * 1000,
  /**
   * A FLAC of silence is tiny and unpacks to hours of sound, on a disk it
   * would fill, and marking a download reads all of it within a minute. This is
   * 50 minutes of CD sound, 31 at 24-bit 48 kHz or 15 at 24-bit 96 kHz.
   */
  maxUnpackedBytes: 512 * 1024 ** 2,
  /**
   * The most sound a FLAC may hold, as the browser unpacks it (4 bytes a
   * sample), for its waveform to be drawn there: 12 minutes of CD sound. The
   * browser holds all of it at once; the worker, which draws the longer ones,
   * never does.
   */
  maxBrowserSoundBytes: 256 * 1024 * 1024,
  /** Loudness levels per track: finer than any player draws, small as JSON. */
  peaks: 2000,
} as const;

/** True for a waveform stored in an older format, which looks flat on loud tracks. */
export function isLegacyWaveform(peaks: readonly number[]): boolean {
  return peaks.length !== audioLimits.peaks && peaks.length !== COMPACT_PEAKS;
}

/** Two for each bar of the widest compact player, which draws about 470. With one, bars differ visibly. */
const COMPACT_PEAKS = 1000;

/**
 * The waveform for the small players of a list, half the size: each
 * value is the average of the two it stands for, as `barHeights` would take
 * it. An older peak waveform stays as it is.
 */
export function compactPeaks(peaks: readonly number[] | null): readonly number[] | null {
  if (peaks === null || peaks.length !== audioLimits.peaks) return peaks;
  const share = audioLimits.peaks / COMPACT_PEAKS;
  return Array.from({ length: COMPACT_PEAKS }, (_, index) => {
    const values = peaks.slice(index * share, (index + 1) * share);
    const average = values.reduce((sum, value) => sum + value, 0) / share;
    return Math.round(average * 1000) / 1000;
  });
}

/**
 * The format from the file's first bytes, never from its name or the
 * browser's type: a renamed file must not be stored as audio.
 */
export function sniffAudioFormat(head: Uint8Array): AudioFormat | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...head.subarray(start, end));
  if (head.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "wav";
  if (head.length >= 4 && ascii(0, 4) === "fLaC") return "flac";
  if (head.length >= 12 && ascii(0, 4) === "FORM" && /^AIF[FC]$/.test(ascii(8, 12))) return "aiff";
  if (head.length >= 3 && ascii(0, 3) === "ID3") return "mp3";
  // An MPEG audio frame header starts with 11 set bits; layer bits 01 = Layer III.
  const [first = 0, second = 0] = head;
  if (head.length >= 2 && first === 0xff && (second & 0xe0) === 0xe0 && (second & 0x06) === 0x02) {
    return "mp3";
  }
  return null;
}

/** What the browser sends after decoding the file; checked by waveformSchema (waveform.ts). */
export interface Waveform {
  peaks: number[];
  durationMs: number;
}

/** Loudness shown from the loudest slice down to this many decibels below it. */
const LEVEL_RANGE_DB = 24;

/**
 * Loudness levels from decoded channels: the average energy (RMS) of each of
 * `count` equal slices rather than its loudest sample, on a decibel scale
 * like the ear's, so sections, breaks and drops show even on a track mastered
 * near 0 dB. 1 is the loudest slice, 0 is `LEVEL_RANGE_DB` below it or
 * quieter. Rounded to keep the stored JSON small. Pure, so the browser and
 * the tests share it.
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
  return levelsOf(energy);
}

/** The decibel scale of `computeLevels`, from the average energy of each slice. */
export function levelsOf(energy: number[]): number[] {
  const loudest = Math.max(...energy);
  if (loudest === 0) return energy;
  return energy.map((value) => {
    if (value === 0) return 0;
    const level = 1 + (20 * Math.log10(value / loudest)) / LEVEL_RANGE_DB;
    return Math.round(Math.max(0, level) * 1000) / 1000;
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

/** Bars compared with this many neighbours on each side to find the local level. */
const DETAIL_NEIGHBOURS = 3;
/** How much a bar's difference from its neighbours is magnified. */
const DETAIL_GAIN = 3;
/**
 * Spreads the loud end of the scale a little. The maintainer wants loud
 * tracks drawn tall (2026-12-19); the magnified detail above keeps a club
 * master from drawing as one solid block.
 */
const LOUD_CONTRAST = 1.2;
/** The lowest bar, as a share of the height: never invisible. The loudest fills it. */
const MIN_BAR = 0.08;

/**
 * Bar heights for a waveform drawn `count` bars wide. Each bar is the average
 * level of its share, with the loud end spread out. A mastered track varies
 * by only a decibel or two inside a section, so each bar's difference from
 * its neighbours is magnified: the overall shape stays true, and the phrases
 * and drops show as curves.
 * Older peak waveforms keep a gentle curve that lifts quiet passages.
 * Without peaks (not computed yet, or audio from a link), a flat line keeps
 * the player usable as a seek bar.
 */
export function barHeights(peaks: readonly number[] | null, count: number): number[] {
  const bars = Math.max(0, Math.floor(count));
  if (peaks === null || peaks.length === 0) return new Array<number>(bars).fill(0.12);
  const legacy = isLegacyWaveform(peaks);
  const averages = Array.from({ length: bars }, (_, bar) => {
    const start = Math.floor((bar * peaks.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * peaks.length) / bars));
    let max = 0;
    let sum = 0;
    for (let index = start; index < end; index += 1) {
      const value = peaks[index] ?? 0;
      max = Math.max(max, value);
      sum += value;
    }
    return legacy ? Math.max(0.04, Math.sqrt(max)) : (sum / (end - start)) ** LOUD_CONTRAST;
  });
  if (legacy) return averages;
  return averages.map((average, bar) => {
    const from = Math.max(0, bar - DETAIL_NEIGHBOURS);
    const to = Math.min(bars - 1, bar + DETAIL_NEIGHBOURS);
    let sum = 0;
    for (let index = from; index <= to; index += 1) sum += averages[index] ?? 0;
    const local = sum / (to - from + 1);
    const shaped = Math.min(1, Math.max(0, local + DETAIL_GAIN * (average - local)));
    return MIN_BAR + (1 - MIN_BAR) * shaped;
  });
}
