import { directionOf } from "./view";

/*
 * The picture that chats show with the address of an artist page (ADR-0010).
 * The program that draws it asks a font service for every letter it does not
 * have, and writes everything from left to right. So LinkTrack decides here
 * which typeface has all letters, where a line ends and how Hebrew runs, and
 * says no to writing it cannot draw: the picture then has the address instead.
 */

export const CARD_SIZE = { width: 1200, height: 630 } as const;

export interface CardFont {
  name: string;
  /** How wide each letter is, for a size of 1. */
  widths: ReadonlyMap<number, number>;
}

/** Which letters a TrueType file has and how wide they are, from its tables cmap and hmtx. */
export function readCardFont(name: string, file: Uint8Array): CardFont {
  const data = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tables = new Map<string, number>();
  for (let index = 0; index < data.getUint16(4); index++) {
    const entry = 12 + index * 16;
    const tag = String.fromCharCode(...file.subarray(entry, entry + 4));
    tables.set(tag, data.getUint32(entry + 8));
  }
  const table = (tag: string): number => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`the font ${name} has no table ${tag}`);
    return at;
  };
  const unitsPerEm = data.getUint16(table("head") + 18);
  const widthCount = data.getUint16(table("hhea") + 34);
  const widthOf = (glyph: number) =>
    data.getUint16(table("hmtx") + Math.min(glyph, widthCount - 1) * 4) / unitsPerEm;

  const cmap = table("cmap");
  const formats = Array.from(
    { length: data.getUint16(cmap + 2) },
    (_, index) => cmap + data.getUint32(cmap + 4 + index * 8 + 4),
  );
  const map = formats.find((at) => data.getUint16(at) === 4);
  if (map === undefined) throw new Error(`the font ${name} has no list of letters`);
  const length = data.getUint16(map + 6);
  const widths = new Map<number, number>();
  for (let segment = 0; segment < length; segment += 2) {
    const end = data.getUint16(map + 14 + segment);
    const start = data.getUint16(map + 16 + length + segment);
    const delta = data.getUint16(map + 16 + 2 * length + segment);
    const offsetAt = map + 16 + 3 * length + segment;
    const offset = data.getUint16(offsetAt);
    for (let letter = start; letter <= end && letter !== 0xffff; letter++) {
      const found =
        offset === 0 ? letter : data.getUint16(offsetAt + offset + 2 * (letter - start));
      const glyph = found === 0 ? 0 : (found + delta) & 0xffff;
      if (glyph !== 0) widths.set(letter, widthOf(glyph));
    }
  }
  return { name, widths };
}

export interface CardText {
  font: string;
  size: number;
  /** The height of a line, for a size of 1. */
  lead: number;
  /** Each line with its letters in the order in which they stand, from the left. */
  lines: string[];
}

export interface CardBox {
  width: number;
  height: number;
  /** The largest and the smallest size of the letters. */
  max: number;
  min: number;
}

/** Pictures and the marks that change them, and letters nobody sees. */
const NOT_LETTERS =
  /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Cf}\u20e3\ufe0f]/gu;
const HEBREW = /\p{Script=Hebrew}/u;
/** In a Hebrew word these would run the other way. */
const LEFT_TO_RIGHT = /[\p{Nd}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const MIRRORED: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[" };
const SIZE_STEP = 2;
const DOTS = "…";

/** Room above capital letters with marks, as in Å. */
const leadOf = (text: string) => (/\p{M}/u.test(text.normalize("NFD")) ? 1.25 : 1.05);

/** A text that fills its box as large as it can, or null when no typeface has all its letters. */
export function setText(
  text: string,
  fonts: readonly CardFont[],
  { width, height, max, min }: CardBox,
): CardText | null {
  const words = text.normalize("NFC").replace(NOT_LETTERS, "").split(/\s+/).filter(Boolean);
  const all = words.join("");
  const font = fonts.find(({ widths }) =>
    Array.from(`${all} ${DOTS}`).every((letter) => widths.has(letter.codePointAt(0) ?? 0)),
  );
  if (all === "" || !font) return null;
  if (words.some((word) => HEBREW.test(word) && LEFT_TO_RIGHT.test(word))) return null;

  const widthOf = (piece: string) =>
    Array.from(piece).reduce(
      (sum, letter) => sum + (font.widths.get(letter.codePointAt(0) ?? 0) ?? 0),
      0,
    );
  const fits = (piece: string, size: number) => widthOf(piece) * size <= width;
  const wrap = (pieces: readonly string[], size: number): string[][] => {
    const lines: string[][] = [];
    for (const piece of pieces) {
      const last = lines.at(-1);
      if (last && fits([...last, piece].join(" "), size)) last.push(piece);
      else lines.push([piece]);
    }
    return lines;
  };
  /** A word in parts that each fit in a line. */
  const broken = (word: string, size: number): string[] => {
    const pieces = [""];
    for (const letter of word) {
      const last = pieces.at(-1) ?? "";
      if (last === "" || fits(last + letter, size)) pieces[pieces.length - 1] = last + letter;
      else pieces.push(letter);
    }
    return pieces;
  };

  const lead = leadOf(all);
  const isRtl = directionOf(all) === "rtl";
  const done = (size: number, lines: string[][]): CardText => ({
    font: font.name,
    size,
    lead,
    lines: lines.map((line) => inPlace(line, isRtl)),
  });
  for (let size = max; size >= min; size -= SIZE_STEP) {
    if (!words.every((word) => fits(word, size))) continue;
    const lines = wrap(words, size);
    if (lines.length * size * lead <= height) return done(size, lines);
  }
  const lines = wrap(
    words.flatMap((word) => broken(word, min)),
    min,
  );
  const room = Math.max(1, Math.floor(height / (min * lead)));
  if (lines.length <= room) return done(min, lines);
  const kept = lines.slice(0, room);
  const last = kept[room - 1] ?? [];
  while (last.length > 1 && !fits(last.join(" ") + DOTS, min)) last.pop();
  last.push((last.pop() ?? "").replace(/[.,;:!?–-]*$/u, "") + DOTS);
  return done(min, kept);
}

/** The letters of a line in the order in which they stand, from the left. */
function inPlace(words: readonly string[], isRtl: boolean): string {
  if (!words.some((word) => HEBREW.test(word))) return words.join(" ");
  // Words that run the same way stand together and keep their order.
  const runs: { isHebrew: boolean; words: string[] }[] = [];
  for (const word of words) {
    const isHebrew = HEBREW.test(word) || (isRtl && !LEFT_TO_RIGHT.test(word));
    const last = runs.at(-1);
    if (last?.isHebrew === isHebrew) last.words.push(word);
    else runs.push({ isHebrew, words: [word] });
  }
  const written = runs.map((run) => {
    const text = run.words.join(" ");
    return run.isHebrew
      ? Array.from(text, (letter) => MIRRORED[letter] ?? letter)
          .reverse()
          .join("")
      : text;
  });
  return (isRtl ? written.reverse() : written).join(" ");
}
