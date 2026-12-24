import { z } from "zod";
import { AUDIO_FORMATS, sniffAudioFormat, type AudioFormat } from "../audio";

/*
 * Rules for the inaudible mark in downloads. The program that writes and reads
 * marks (audiowmark) reads many formats but writes only WAV; LAME turns that
 * into an MP3. So every file leaves as one of those two, or unmarked when the
 * program cannot read it at all.
 */

/** What a marked copy can be. */
export type MarkedFormat = Extract<AudioFormat, "wav" | "mp3">;

const MARKED_FORMAT: Readonly<Record<string, MarkedFormat>> = {
  wav: "wav",
  flac: "wav",
  aif: "wav",
  aiff: "wav",
  mp3: "mp3",
  ogg: "mp3",
  opus: "mp3",
};

function extensionOf(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : null;
}

/**
 * The format a marked copy leaves in, or null for a file that cannot be
 * marked, such as a stems archive. Decided from the name, because the campaign
 * screen warns the artist long before anyone downloads the file, and the
 * warning and the download must never disagree.
 */
export function markedFormatFor(fileName: string): MarkedFormat | null {
  const extension = extensionOf(fileName);
  return extension !== null && Object.hasOwn(MARKED_FORMAT, extension)
    ? (MARKED_FORMAT[extension] ?? null)
    : null;
}

/** The same for an uploaded file, whose content says what it is. */
export const markedFormatOf = (format: AudioFormat): MarkedFormat =>
  format === "mp3" ? "mp3" : "wav";

/** The download's name, with the ending of the format it really has. */
export function markedFileName(fileName: string, format: MarkedFormat): string {
  const extension = extensionOf(fileName);
  if (extension === null) return `${fileName}.${format}`;
  return extension === format
    ? fileName
    : `${fileName.slice(0, fileName.lastIndexOf("."))}.${format}`;
}

const answerSchema = z.object({ matches: z.array(z.object({ bits: z.string() })) });
const MARK = /^[0-9a-f]{32}$/;

/** The longest short mark audiowmark has: a million of them in each workspace. */
export const SHORT_MARK_BITS = 20;
const SHORT_MARK = /^[0-9a-f]{5}$/;
/** What an empty window could be read as, so it is never given to anyone. */
const NO_SHORT_MARK = "00000";

/** A short mark from a random whole number: five lowercase hex digits. */
export function shortMarkOf(random: number): string {
  const mark = (random % 2 ** SHORT_MARK_BITS).toString(16).padStart(NO_SHORT_MARK.length, "0");
  return mark === NO_SHORT_MARK ? "00001" : mark;
}

/**
 * The patterns in audiowmark's JSON answer, each once; null when the answer
 * cannot be read. A file without a mark also gives patterns, all random, so a
 * pattern means nothing until it equals a stored mark. Scores are left out on
 * purpose: they must never decide a match.
 */
export const marksFrom = (answer: unknown): string[] | null => patternsFrom(answer, MARK);

/**
 * The same for short marks. Those carry a check: of the sound without a mark,
 * none passes it, so most files give no pattern at all. A pattern still names
 * nobody until it equals a stored mark.
 */
export const shortMarksFrom = (answer: unknown): string[] | null =>
  patternsFrom(answer, SHORT_MARK);

function patternsFrom(answer: unknown, form: RegExp): string[] | null {
  const parsed = answerSchema.safeParse(answer);
  if (!parsed.success) return null;
  const marks = parsed.data.matches.map((match) => match.bits.toLowerCase());
  return [...new Set(marks)].filter((mark) => form.test(mark));
}

export const LEAK_FORMATS = [...AUDIO_FORMATS, "ogg"] as const;
export type LeakFormat = (typeof LEAK_FORMATS)[number];

/** What a file dropped on the leak page is, from its first bytes. */
export function sniffLeakFormat(head: Uint8Array): LeakFormat | null {
  const audio = sniffAudioFormat(head);
  if (audio !== null) return audio;
  const magic = String.fromCharCode(...head.subarray(0, 4));
  return magic === "OggS" ? "ogg" : null;
}
