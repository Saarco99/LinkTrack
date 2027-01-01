import sharp from "sharp";

/*
 * Reads a QR code from a picture, written from the standard (ISO/IEC 18004)
 * and not from the package that draws ours. Enough for a web address: a clean,
 * upright code with the error correction M, versions 1 to 6, one text in bytes.
 */

/** Blocks the data is spread over, and bytes of data in each, for M. */
const BLOCKS = [
  [1, 16],
  [1, 28],
  [1, 44],
  [2, 32],
  [2, 43],
  [4, 27],
] as const;
const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Dark or light for each square, and how wide the white edge is. */
async function squaresOf(picture: Buffer): Promise<{ dark: boolean[][]; edge: number }> {
  const { data, info } = await sharp(picture)
    .flatten({ background: "#ffffff" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const isDark = (x: number, y: number) =>
    (data[(y * info.width + x) * info.channels] ?? 255) < 128;
  const start = Array.from({ length: info.width }, (_, at) => at).find((at) => isDark(at, at));
  if (start === undefined) throw new Error("nothing dark in the picture");
  // The first corner mark is seven squares wide.
  let end = start;
  while (isDark(end, start)) end++;
  const square = (end - start) / 7;
  const size = Math.round((info.width - 2 * start) / square);
  const middle = (at: number) => Math.floor(start + (at + 0.5) * square);
  return {
    edge: start / square,
    dark: Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, column) => isDark(middle(column), middle(row))),
    ),
  };
}

/** Squares that hold no data: marks in the corners, lines between them, and how to read the rest. */
function isFixed(row: number, column: number, size: number): boolean {
  if (row === 6 || column === 6) return true;
  if (row <= 8 && (column <= 8 || column >= size - 8)) return true;
  if (row >= size - 8 && column <= 8) return true;
  const mark = size - 7;
  return size > 21 && Math.abs(row - mark) <= 2 && Math.abs(column - mark) <= 2;
}

export async function readQr(picture: Buffer): Promise<{ text: string; edge: number }> {
  const { dark, edge } = await squaresOf(picture);
  const size = dark.length;
  const at = (row: number, column: number) => dark[row]?.[column] ?? false;
  const blocks = BLOCKS[(size - 21) / 4];
  if (!blocks) throw new Error(`no code of ${size} squares is known here`);

  const format = [0, 1, 2, 3, 4].reduce((sum, bit) => sum * 2 + Number(at(8, bit)), 0) ^ 0b10101;
  if (format >> 3 !== 0) throw new Error("not the error correction M");
  const mask = MASKS[format & 7];

  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (isFixed(row, column, size)) continue;
        bits.push(Number(at(row, column) !== mask?.(row, column)));
      }
    }
    up = !up;
  }
  const byteAt = (index: number) =>
    bits.slice(index * 8, index * 8 + 8).reduce((sum, bit) => sum * 2 + bit, 0);
  // The blocks are written in turns, one byte of each.
  const [count, length] = blocks;
  const data = Array.from({ length: count }, (_, block) =>
    Array.from({ length }, (_, index) => byteAt(index * count + block)),
  ).flat();

  const stream = data.map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const number = (from: number, width: number) => parseInt(stream.slice(from, from + width), 2);
  if (number(0, 4) !== 0b0100) throw new Error("not a text in bytes");
  const letters = Array.from({ length: number(4, 8) }, (_, index) => number(12 + index * 8, 8));
  return { text: Buffer.from(letters).toString("utf8"), edge };
}
