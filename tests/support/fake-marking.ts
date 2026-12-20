import { readFile, writeFile } from "node:fs/promises";
import { MarkingError, type MarkingTool } from "@/server/audio/marking-tool";

/*
 * A stand-in for audiowmark and LAME: it writes the mark and a fingerprint of
 * the key as plain text into the audio, and reads it back with the same key
 * only. It tests everything around the programs, never the mark's quality.
 */

const FINGERPRINT_LENGTH = 8;

/** Room for the pattern inside a WAV's sound, past any header. */
const OFFSET = 64;
/** Past the soft edge of a short mark's first window as well. */
const SHORT_OFFSET = 8000;

export interface FakeMarkingTool extends MarkingTool {
  /** Copies marked from start to end. */
  added: { format: string; mark: string }[];
  /** Marks hidden in a clip of short windows. */
  addedShort: string[];
  searches: boolean[];
  shortSearches: number;
  /** Makes short marks unreadable this many times, as a dense master would. */
  weakClips: number;
  /** What every file that is no WAV is heard as; without it, silence. */
  heard: Buffer | null;
  /** Makes every call fail, as a broken or overloaded program would. */
  broken: boolean;
}

export function createFakeMarkingTool(options: { delayMs?: number } = {}): FakeMarkingTool {
  const pattern = (key: string, mark: string) => `{{${key.slice(0, FINGERPRINT_LENGTH)}:${mark}}}`;
  const tool: FakeMarkingTool = {
    added: [],
    addedShort: [],
    searches: [],
    shortSearches: 0,
    weakClips: 0,
    heard: null,
    broken: false,
    async add({ input, output, format, key, mark }) {
      tool.added.push({ format, mark });
      await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 0));
      if (tool.broken) {
        await writeFile(output, "half a file");
        throw new MarkingError("failed");
      }
      const sound = await readFile(input);
      sound.write(pattern(key, mark), OFFSET);
      await writeFile(output, sound);
    },
    async find({ input, key, detectSpeed }) {
      tool.searches.push(detectSpeed);
      if (tool.broken) throw new MarkingError("failed");
      const text = (await readFile(input)).toString("latin1");
      const found = [...text.matchAll(/\{\{([0-9a-f]{8}):([0-9a-f]{32})\}\}/g)]
        .filter((match) => match[1] === key.slice(0, FINGERPRINT_LENGTH))
        .map((match) => match[2] ?? "");
      // Like the real program, it always reports random patterns as well.
      return [...found, "c887c2d03d223e65c30f4e50d8f96677"];
    },
    async addShort({ input, output, key, mark }) {
      tool.addedShort.push(mark);
      await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 0));
      if (tool.broken) throw new MarkingError("failed");
      const sound = await readFile(input);
      if (tool.weakClips > 0) tool.weakClips -= 1;
      else sound.write(pattern(key, mark), SHORT_OFFSET);
      await writeFile(output, sound);
    },
    async findShort({ input, key }) {
      tool.shortSearches += 1;
      if (tool.broken) throw new MarkingError("failed");
      const text = (await readFile(input)).toString("latin1");
      return [...text.matchAll(/\{\{([0-9a-f]{8}):([0-9a-f]{5})\}\}/g)]
        .filter((match) => match[1] === key.slice(0, FINGERPRINT_LENGTH))
        .map((match) => match[2] ?? "");
    },
    // Without sound there is no window, so the mark runs from start to end.
    async *decode(input) {
      await readFile(input);
      if (tool.broken) throw new MarkingError("failed");
      yield tool.heard ?? quietWav(0);
    },
    /** The sound as it came: an MP3 in name only. */
    async encodeMp3({ input, output }) {
      if (tool.broken) throw new MarkingError("failed");
      await writeFile(output, typeof input === "string" ? await readFile(input) : input);
    },
  };
  return tool;
}

/** A 16-bit mono WAV of `seconds` at 8 kHz, big enough to carry the fake pattern. */
export function quietWav(seconds = 1): Buffer {
  const data = seconds * 16_000;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(data, 40);
  return wav;
}
