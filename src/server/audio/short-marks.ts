import { createReadStream } from "node:fs";
import { copyFile, open, readFile, writeFile } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { MarkedFormat } from "@/server/domain/leaks/marking";
import {
  atOriginalSpeed,
  findOffsets,
  outlineOf,
  type Outline,
} from "@/server/domain/leaks/alignment";
import {
  chooseWindows,
  LEVELS_PER_SECOND,
  WINDOW_COUNTS,
  WINDOW_SECONDS,
} from "@/server/domain/leaks/windows";
import { createLevelMeter } from "./levels";
import { MarkingError, MP3_KBITS, type MarkingTool } from "./marking-tool";
import {
  fadedInto,
  frameBytes,
  PLAIN_HEADER_BYTES,
  plainHeader,
  plainHeaderFormat,
  plainWav,
  readWavSound,
  type PcmFormat,
} from "./wav";

/*
 * Marks that touch only a few short windows of a track. The windows are cut
 * out, joined into one clip of some seconds, marked as one, and put back with
 * soft edges; every other sample is copied. To read the mark, the same windows
 * are cut from the leaked file and joined again, which is why where they are
 * is stored with the track.
 */

/** Where one master carries its short marks; everything the finder needs of it. */
export interface MarkPlan {
  seconds: number;
  /** Window starts in seconds: the smallest set first, larger ones if it cannot be read. */
  sets: number[][];
  outline: Outline;
}

interface Sound {
  format: PcmFormat;
  /** A WAV header for `samples`, so that both together are a WAV. */
  header: Buffer;
  /** Must be read, at least in part: what makes it only stops then. */
  samples: AsyncIterable<Buffer>;
}

/** Opens any file the marking program reads, as plain samples. */
async function openSound(tool: MarkingTool, file: string): Promise<Sound> {
  const wav = await readWavSound(file);
  if (wav !== null) {
    const { start, bytes, ...format } = wav;
    const samples = createReadStream(file, { start, end: start + bytes - 1 });
    return { format, header: plainHeader(bytes, format), samples };
  }
  const decoded = tool.decode(file)[Symbol.asyncIterator]();
  let head = Buffer.alloc(0);
  while (head.length < PLAIN_HEADER_BYTES) {
    const next = await decoded.next();
    if (next.done) throw new MarkingError("failed");
    head = Buffer.concat([head, next.value]);
  }
  const header = head.subarray(0, PLAIN_HEADER_BYTES);
  const format = plainHeaderFormat(header);
  if (format === null) {
    await decoded.return?.();
    throw new MarkingError("failed");
  }
  async function* samples() {
    try {
      yield head.subarray(PLAIN_HEADER_BYTES);
      for (let next = await decoded.next(); !next.done; next = await decoded.next()) {
        yield next.value;
      }
    } finally {
      await decoded.return?.();
    }
  }
  return { format, header, samples: samples() };
}

/** Told how many seconds of the sound have passed, for whoever waits. */
export type Heard = (second: number) => void;

/** The same sound, and word of how far it is. */
async function* followed(
  samples: AsyncIterable<Buffer>,
  format: PcmFormat,
  heard: Heard,
): AsyncGenerator<Buffer> {
  const second = format.sampleRate * frameBytes(format);
  let at = 0;
  for await (const chunk of samples) {
    yield chunk;
    at += chunk.length;
    heard(at / second);
  }
}

const unheard: Heard = () => undefined;

async function measure(tool: MarkingTool, file: string, heard = unheard) {
  const { format, samples } = await openSound(tool, file);
  const meter = createLevelMeter(format);
  for await (const chunk of followed(samples, format, heard)) meter.push(chunk);
  const levels = meter.finish();
  return { levels, seconds: levels.frames / format.sampleRate };
}

/** Listens through a master once and decides where its marks go. */
export async function planMarks(
  tool: MarkingTool,
  master: string,
  heard?: Heard,
): Promise<MarkPlan> {
  const { levels, seconds } = await measure(tool, master, heard);
  const sets = WINDOW_COUNTS.map((count) => chooseWindows(levels, count));
  return {
    seconds,
    sets: sets.filter((set) => set !== null),
    outline: outlineOf(levels.loudness),
  };
}

/** A part of the samples, in bytes. It may reach past either end. */
interface Span {
  from: number;
  length: number;
}

/** Copies spans out of passing sound; what lies outside the file stays silent. */
async function collect(samples: AsyncIterable<Buffer>, spans: readonly Span[]): Promise<Buffer[]> {
  const parts = spans.map((span) => Buffer.alloc(span.length));
  const end = Math.max(0, ...spans.map((span) => span.from + span.length));
  let at = 0;
  for await (const chunk of samples) {
    for (const [index, { from, length }] of spans.entries()) {
      const start = Math.max(from, at);
      if (start < Math.min(from + length, at + chunk.length)) {
        chunk.copy(parts[index] ?? Buffer.alloc(0), start - from, start - at);
      }
    }
    at += chunk.length;
    if (at >= end) break;
  }
  return parts;
}

/** The spans of one set, in a copy that starts `late` seconds later and runs `stretch` as long. */
function spansOf(set: readonly number[], format: PcmFormat, late = 0, stretch = 1): Span[] {
  const size = frameBytes(format);
  const length = Math.round(WINDOW_SECONDS * stretch * format.sampleRate) * size;
  return set.map((start) => ({
    from: Math.round((start + late) * stretch * format.sampleRate) * size,
    length,
  }));
}

/** The same sound, with the patches over it as it passes. */
async function* patched(
  samples: AsyncIterable<Buffer>,
  patches: readonly { from: number; sound: Buffer }[],
): AsyncGenerator<Buffer> {
  let at = 0;
  for await (const chunk of samples) {
    const out = Buffer.from(chunk);
    for (const { from, sound } of patches) {
      const start = Math.max(from, at);
      if (start < Math.min(from + sound.length, at + out.length)) {
        sound.copy(out, start - at, start - from);
      }
    }
    at += out.length;
    yield out;
  }
}

export interface WorkFiles {
  newWorkFile(): Promise<string>;
  discard(file: string): Promise<void>;
}

async function withWorkFiles<T>(
  files: WorkFiles,
  count: number,
  work: (...paths: string[]) => Promise<T>,
): Promise<T> {
  const paths: string[] = [];
  try {
    while (paths.length < count) paths.push(await files.newWorkFile());
    return await work(...paths);
  } finally {
    for (const file of paths) await files.discard(file);
  }
}

/**
 * What the marked windows must survive, on their own, before a copy is sent.
 * An MP3 of the whole track treats them more gently than one of the windows
 * alone, but not always: at 112 kbit/s one copy of a dense master was lost in
 * an MP3 128 of the whole track (measured 2026-12-20). 96 leaves a margin.
 */
const CHECK_KBITS = 96;

interface MarkJob {
  input: string;
  output: string;
  format: MarkedFormat;
  key: string;
  mark: string;
  plan: MarkPlan;
  files: WorkFiles;
  heard?: (step: "cut" | "check" | "write", second: number) => void;
}

/**
 * Writes `output` with the mark in the smallest set of windows that can be
 * read back after a poor MP3. False when none can: an MP3 that was begun is no
 * copy then, and the file needs the mark that runs from start to end.
 *
 * Writing an MP3 takes far longer than the check, which nearly always ends
 * well, so both run at once. It is stopped when the mark is too weak. A WAV is
 * only copied, and waits for the check.
 */
export async function addShortMark(tool: MarkingTool, job: MarkJob): Promise<boolean> {
  for (const set of job.plan.sets) {
    const { format, samples } = await openSound(tool, job.input);
    const spans = spansOf(set, format);
    const heard = (second: number) => job.heard?.("cut", second);
    const originals = await collect(followed(samples, format, heard), spans);
    job.heard?.("cut", Infinity);
    const sounds = await markParts(tool, job, format, originals);
    const patches = sounds.map((sound, index) => ({ from: spans[index]?.from ?? 0, sound }));
    const stop = new AbortController();
    const write = () => writeCopy(tool, job, patches, stop.signal);
    const early = job.format === "mp3" ? write() : null;
    // Its failure is read below, after the check.
    early?.catch(() => undefined);
    let isReadable = false;
    try {
      isReadable = await canBeRead(tool, job, format, sounds);
    } finally {
      if (!isReadable) {
        stop.abort();
        await early?.catch(() => undefined);
      }
    }
    if (!isReadable) continue;
    job.heard?.("check", Infinity);
    await (early ?? write());
    return true;
  }
  return false;
}

/** The windows with the mark in them, and soft edges. */
function markParts(
  tool: MarkingTool,
  { files, key, mark }: MarkJob,
  format: PcmFormat,
  originals: readonly Buffer[],
): Promise<Buffer[]> {
  return withWorkFiles(files, 2, async (clip = "", marked = "") => {
    const joined = Buffer.concat(originals);
    await writeFile(clip, plainWav(joined, format));
    await tool.addShort({ input: clip, output: marked, key, mark });
    const result = await readWavSound(marked);
    if (
      result?.bits !== format.bits ||
      result.float !== format.float ||
      result.bytes !== joined.length
    ) {
      throw new MarkingError("failed");
    }
    // Work files are made at run time; the build must not look for them.
    const sound = (await readFile(/* turbopackIgnore: true */ marked)).subarray(
      result.start,
      result.start + result.bytes,
    );
    let at = 0;
    return originals.map((original) => {
      const part = fadedInto(original, sound.subarray(at, at + original.length), format);
      at += original.length;
      return part;
    });
  });
}

/** Whether the mark is still found after a poor MP3, with the soft edges on, as the copy has them. */
function canBeRead(
  tool: MarkingTool,
  { files, key, mark }: MarkJob,
  format: PcmFormat,
  parts: readonly Buffer[],
): Promise<boolean> {
  return withWorkFiles(files, 2, async (clip = "", poor = "") => {
    await writeFile(clip, plainWav(Buffer.concat(parts), format));
    await tool.encodeMp3({ input: clip, output: poor, kbits: CHECK_KBITS });
    return (await tool.findShort({ input: poor, key })).includes(mark);
  });
}

async function writeCopy(
  tool: MarkingTool,
  { input, output, format, heard }: MarkJob,
  patches: readonly { from: number; sound: Buffer }[],
  signal: AbortSignal,
): Promise<void> {
  const wav = format === "wav" ? await readWavSound(input) : null;
  if (wav !== null) {
    await copyFile(input, output);
    const copy = await open(output, "r+");
    try {
      for (const { from, sound } of patches) {
        await copy.write(sound, 0, sound.length, wav.start + from);
      }
    } finally {
      await copy.close();
    }
    return;
  }
  const sound = await openSound(tool, input);
  const whole = (async function* () {
    yield sound.header;
    const samples = followed(sound.samples, sound.format, (second) => heard?.("write", second));
    yield* patched(samples, patches);
  })();
  if (format === "wav") await writeFile(output, whole, { mode: 0o600, signal });
  else await tool.encodeMp3({ input: whole, output, kbits: MP3_KBITS, signal });
}

/** A copy that runs this much longer or shorter was probably sped up or slowed down. */
const SPEED_CHANGE = { least: 0.002, most: 0.12 };
/** Each place costs a few seconds, and the right one is nearly always the first. */
const MAX_PLACES = 4;
const PLACES_PER_PLAN = 2;

interface FittingPlace<P> {
  plan: P;
  /** Seconds the copy starts later than the master. */
  late: number;
  /** How much longer than the master the copy takes. */
  stretch: number;
  likeness: number;
}

/** The places where one of the masters fits the copy, the likeliest first. */
async function fittingPlaces<P extends MarkPlan>(
  outline: Outline,
  seconds: number,
  plans: readonly P[],
): Promise<FittingPlace<P>[]> {
  const places: FittingPlace<P>[] = [];
  for (const plan of plans) {
    // Some milliseconds of work for each; the web app answers in between.
    await nextTurn();
    const stretch = seconds / plan.seconds;
    const change = Math.abs(stretch - 1);
    const speeds = change >= SPEED_CHANGE.least && change <= SPEED_CHANGE.most ? [1, stretch] : [1];
    for (const speed of speeds) {
      const copy = speed === 1 ? outline : atOriginalSpeed(outline, speed);
      for (const { offset, likeness } of findOffsets(copy, plan.outline).slice(
        0,
        PLACES_PER_PLAN,
      )) {
        places.push({ plan, late: offset / LEVELS_PER_SECOND, stretch: speed, likeness });
      }
    }
  }
  return places.sort((a, b) => b.likeness - a.likeness).slice(0, MAX_PLACES);
}

/**
 * Looks for short marks at every place where one of these masters fits the
 * file. `owners` says whose a mark is; the search ends with the first that
 * belongs to someone.
 */
export async function findShortMarks<P extends MarkPlan, T>(
  tool: MarkingTool,
  job: { input: string; key: string; plans: readonly P[]; files: WorkFiles },
  owners: (plan: P, marks: string[]) => Promise<T[]>,
): Promise<T[]> {
  if (job.plans.length === 0) return [];
  const { levels, seconds } = await measure(tool, job.input);
  const places = await fittingPlaces(outlineOf(levels.loudness), seconds, job.plans);
  for (const { plan, late, stretch } of places) {
    const { format, samples } = await openSound(tool, job.input);
    const spans = plan.sets.map((set) => spansOf(set, format, late, stretch));
    const parts = await collect(samples, spans.flat());
    // A changed speed is undone by naming the rate the original would have.
    const played = { ...format, sampleRate: Math.round(format.sampleRate * stretch) };
    for (const set of spans) {
      const clip = plainWav(Buffer.concat(parts.splice(0, set.length)), played);
      const marks = await withWorkFiles(job.files, 1, async (file = "") => {
        await writeFile(file, clip);
        return tool.findShort({ input: file, key: job.key });
      });
      const found = await owners(plan, marks);
      if (found.length > 0) return found;
    }
  }
  return [];
}
