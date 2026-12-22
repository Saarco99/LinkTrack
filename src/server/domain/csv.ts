/*
 * A small RFC 4180 reader instead of a dependency. The grammar is a few lines
 * of state machine, and owning it gives what an import preview needs: limits
 * enforced while reading, spreadsheet row numbers for every record, a distinct
 * code for each way a file can be unreadable, and no third-party code handling
 * uploaded contact lists.
 */

export const csvDelimiters = [",", ";", "\t"] as const;
export type CsvDelimiter = (typeof csvDelimiters)[number];

export type CsvDecodeError = "spreadsheet_file" | "invalid_encoding";

// .xlsx, .ods and .numbers files are ZIP archives; legacy .xls is an OLE file.
const SPREADSHEET_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0xd0, 0xcf, 0x11, 0xe0],
];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * Decodes an uploaded file as UTF-8, or as UTF-16 when it starts with a byte
 * order mark (Excel's "Unicode Text" export). A leading BOM is dropped.
 *
 * Bytes that are not valid UTF-8 are refused rather than guessed: an older
 * Excel "CSV" export is in a regional code page, and decoding it as the wrong
 * one would silently garble accented names.
 */
export function decodeCsv(
  bytes: Uint8Array,
): { ok: true; text: string } | { ok: false; error: CsvDecodeError } {
  if (SPREADSHEET_SIGNATURES.some((signature) => startsWith(bytes, signature))) {
    return { ok: false, error: "spreadsheet_file" };
  }
  const encoding = startsWith(bytes, [0xff, 0xfe])
    ? "utf-16le"
    : startsWith(bytes, [0xfe, 0xff])
      ? "utf-16be"
      : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "invalid_encoding" };
  }
  // No text file contains NUL, and Postgres cannot store it in a text column.
  if (text.includes("\u0000")) return { ok: false, error: "invalid_encoding" };
  return { ok: true, text };
}

function isDelimiter(value: string | undefined): value is CsvDelimiter {
  return (csvDelimiters as readonly (string | undefined)[]).includes(value);
}

/**
 * Picks the delimiter that occurs most often, outside quotes, in the first
 * line. Header names rarely contain one, and Excel writes ";" wherever the
 * comma is the decimal separator (most of Europe), so both are common. Ties go
 * to the comma.
 */
function detectDelimiter(text: string): CsvDelimiter {
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const char of text) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === "\n") break;
    else if (!inQuotes && isDelimiter(char)) counts[char] += 1;
  }
  return csvDelimiters.reduce((best, delimiter) =>
    counts[delimiter] > counts[best] ? delimiter : best,
  );
}

/** One non-blank record; `row` counts every line a spreadsheet would show, blank ones included. */
export type CsvRecord = { row: number; cells: string[] };

export type CsvParseError =
  { code: "unterminated_quote"; row: number } | { code: "too_many_records" };

export type CsvParseResult =
  { ok: true; delimiter: CsvDelimiter; records: CsvRecord[] } | { ok: false; error: CsvParseError };

/**
 * Reads CSV text: quoted fields with "" escapes and embedded delimiters or line
 * breaks, CRLF, LF or CR line endings, and an optional Excel `sep=` first line.
 * Records whose cells are all blank are skipped but still counted for row
 * numbers, so the numbers match what the artist sees in their spreadsheet.
 *
 * Where RFC 4180 is broken in ways spreadsheets tolerate, so is this: a quote
 * inside an unquoted field is literal text, and text after a closing quote is
 * appended. Only an unterminated quote is an error, because everything after
 * it would be swallowed into one field.
 *
 * Stops with `too_many_records` as soon as there are more than `maxRecords`
 * non-blank records, so an oversized file is never held in memory in full.
 */
export function parseCsv(text: string, options: { maxRecords: number }): CsvParseResult {
  const unified = text.replace(/\r\n?/g, "\n");
  const hint = /^"?sep=(.)"?\n/i.exec(unified);
  const body = hint ? unified.slice(hint[0].length) : unified;
  const hinted = hint?.[1];
  const delimiter = isDelimiter(hinted) ? hinted : detectDelimiter(body);

  const records: CsvRecord[] = [];
  let row = 0;
  let cells: string[] = [];
  let field = "";
  let atFieldStart = true;
  let inQuotes = false;
  let quoteRow = 0;

  const endRecord = (): boolean => {
    row += 1;
    cells.push(field);
    if (cells.some((cell) => cell.trim() !== "")) records.push({ row, cells });
    cells = [];
    field = "";
    atFieldStart = true;
    return records.length <= options.maxRecords;
  };

  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (inQuotes) {
      if (char !== '"') {
        field += char;
      } else if (body.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else {
        inQuotes = false;
      }
    } else if (char === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
      quoteRow = row + 1;
    } else if (char === delimiter) {
      cells.push(field);
      field = "";
      atFieldStart = true;
    } else if (char === "\n") {
      if (!endRecord()) return { ok: false, error: { code: "too_many_records" } };
    } else {
      field += char;
      atFieldStart = false;
    }
  }

  if (inQuotes) return { ok: false, error: { code: "unterminated_quote", row: quoteRow } };
  // The last line has no line break after it unless the file ends with one.
  if ((!atFieldStart || cells.length > 0) && !endRecord()) {
    return { ok: false, error: { code: "too_many_records" } };
  }
  return { ok: true, delimiter, records };
}

function csvCell(value: string): string {
  // Names, notes and titles may be read as spreadsheet formulas when opened.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Writes a CSV file for spreadsheets: every cell quoted, CRLF line endings,
 * and cells that start like a formula prefixed with an apostrophe so Excel,
 * Numbers and Google Sheets show them as text instead of running them.
 */
export function writeCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
