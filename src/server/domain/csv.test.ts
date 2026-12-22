import { describe, expect, it } from "vitest";
import { decodeCsv, parseCsv, writeCsv, type CsvParseResult } from "./csv";

const limit = { maxRecords: 100 };

function cellsOf(result: CsvParseResult): string[][] {
  if (!result.ok) throw new Error(`parse failed: ${result.error.code}`);
  return result.records.map((record) => record.cells);
}

function rowsOf(result: CsvParseResult): number[] {
  if (!result.ok) throw new Error(`parse failed: ${result.error.code}`);
  return result.records.map((record) => record.row);
}

describe("decodeCsv", () => {
  const utf8 = (text: string) => new TextEncoder().encode(text);

  it("decodes UTF-8 and drops a byte order mark", () => {
    expect(decodeCsv(utf8("Name\nRéna"))).toEqual({ ok: true, text: "Name\nRéna" });
    expect(decodeCsv(utf8("﻿Name\nRéna"))).toEqual({
      ok: true,
      text: "Name\nRéna",
    });
  });

  it("decodes UTF-16 files that start with a byte order mark", () => {
    const le = new Uint8Array([0xff, 0xfe, 0x4e, 0x00, 0xe9, 0x00]);
    const be = new Uint8Array([0xfe, 0xff, 0x00, 0x4e, 0x00, 0xe9]);
    expect(decodeCsv(le)).toEqual({ ok: true, text: "Né" });
    expect(decodeCsv(be)).toEqual({ ok: true, text: "Né" });
  });

  it("refuses bytes that are not UTF-8, such as a Windows-1252 export", () => {
    expect(decodeCsv(new Uint8Array([0x52, 0xe9, 0x6e, 0x61]))).toEqual({
      ok: false,
      error: "invalid_encoding",
    });
  });

  it("refuses NUL characters", () => {
    expect(decodeCsv(utf8("Name\u0000\n"))).toEqual({ ok: false, error: "invalid_encoding" });
  });

  it.each([
    ["an .xlsx file", [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]],
    ["an .xls file", [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]],
  ])("recognizes %s", (_, bytes) => {
    expect(decodeCsv(new Uint8Array(bytes))).toEqual({ ok: false, error: "spreadsheet_file" });
  });

  it("decodes an empty file to empty text", () => {
    expect(decodeCsv(new Uint8Array())).toEqual({ ok: true, text: "" });
  });
});

describe("parseCsv", () => {
  it("reads a simple file", () => {
    expect(parseCsv("Name,Email\nNova,nova@example.com\n", limit)).toEqual({
      ok: true,
      delimiter: ",",
      records: [
        { row: 1, cells: ["Name", "Email"] },
        { row: 2, cells: ["Nova", "nova@example.com"] },
      ],
    });
  });

  it("reads quoted fields with delimiters, escaped quotes and line breaks", () => {
    const text = 'Name,Notes\n"Rivers, Kai","Said ""yes""\r\nat the show",x\n';
    expect(cellsOf(parseCsv(text, limit))).toEqual([
      ["Name", "Notes"],
      ["Rivers, Kai", 'Said "yes"\nat the show', "x"],
    ]);
  });

  it.each([
    ["CRLF", "a,b\r\nc,d\r\n"],
    ["LF", "a,b\nc,d\n"],
    ["CR", "a,b\rc,d\r"],
    ["no final line break", "a,b\nc,d"],
  ])("accepts %s line endings", (_, text) => {
    expect(cellsOf(parseCsv(text, limit))).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("keeps empty cells, including a trailing one", () => {
    expect(cellsOf(parseCsv('a,,""\n,b,\n', limit))).toEqual([
      ["a", "", ""],
      ["", "b", ""],
    ]);
  });

  it("skips blank records but counts them in row numbers", () => {
    const text = 'Name\n\nNova\n,,\n  \n""\n"Kai\nRivers"\nLumen\n';
    const result = parseCsv(text, limit);
    expect(cellsOf(result)).toEqual([["Name"], ["Nova"], ["Kai\nRivers"], ["Lumen"]]);
    expect(rowsOf(result)).toEqual([1, 3, 7, 8]);
  });

  it("treats a stray quote inside an unquoted field as text, like spreadsheets do", () => {
    expect(cellsOf(parseCsv('12" vinyl,"a"b\n', limit))).toEqual([['12" vinyl', "ab"]]);
  });

  it("keeps spaces before a quote as text, as RFC 4180 says", () => {
    expect(cellsOf(parseCsv('a, "b"\n', limit))).toEqual([["a", ' "b"']]);
  });

  it("reports an unterminated quote with the row where it starts", () => {
    expect(parseCsv('Name,Notes\nNova,ok\nKai,"never closed\nLumen,x\n', limit)).toEqual({
      ok: false,
      error: { code: "unterminated_quote", row: 3 },
    });
  });

  describe("delimiter detection", () => {
    it.each([
      [";", "Name;Email;Notes, misc\nNova;nova@example.com;x\n"],
      ["\t", "Name\tEmail\nNova\tnova@example.com\n"],
      [",", 'Name,"Email; primary"\nNova,nova@example.com\n'],
      [",", "Name;Email,Tags\n"],
      [",", "Name\nNova\n"],
    ])("detects %j", (delimiter, text) => {
      expect(parseCsv(text, limit)).toMatchObject({ ok: true, delimiter });
    });

    it("splits semicolon files and keeps commas inside cells", () => {
      expect(cellsOf(parseCsv("Name;Tags\nNova;techno, house\n", limit))).toEqual([
        ["Name", "Tags"],
        ["Nova", "techno, house"],
      ]);
    });

    it.each(["sep=;\n", '"sep=;"\r\n', "SEP=;\n"])(
      "follows an Excel %j hint and leaves it out of the rows",
      (hint) => {
        const result = parseCsv(`${hint}Name,Notes;Email\nNova, DJ;nova@example.com\n`, limit);
        expect(result).toMatchObject({ ok: true, delimiter: ";" });
        expect(cellsOf(result)).toEqual([
          ["Name,Notes", "Email"],
          ["Nova, DJ", "nova@example.com"],
        ]);
        expect(rowsOf(result)).toEqual([1, 2]);
      },
    );

    it("drops an unsupported hint and detects instead", () => {
      expect(cellsOf(parseCsv("sep=|\nName,Email\n", limit))).toEqual([["Name", "Email"]]);
    });
  });

  it("stops once there are more non-blank records than allowed", () => {
    expect(parseCsv("a\nb\nc\n", { maxRecords: 2 })).toEqual({
      ok: false,
      error: { code: "too_many_records" },
    });
    expect(parseCsv("a\nb\nc", { maxRecords: 2 })).toEqual({
      ok: false,
      error: { code: "too_many_records" },
    });
    expect(parseCsv("a\n\n\n\nb\n\n", { maxRecords: 2 }).ok).toBe(true);
  });

  it("returns no records for empty text", () => {
    expect(parseCsv("", limit)).toEqual({ ok: true, delimiter: ",", records: [] });
    expect(parseCsv("\n\n", limit)).toEqual({ ok: true, delimiter: ",", records: [] });
  });
});

describe("writeCsv", () => {
  it("quotes CSV values and neutralizes spreadsheet formulas", () => {
    expect(writeCsv(["recipient", "state"], [['=HYPERLINK("x")', "sent"]])).toBe(
      '"recipient","state"\r\n"\'=HYPERLINK(""x"")","sent"\r\n',
    );
  });

  it("escapes every formula start and keeps line breaks inside one cell", () => {
    const csv = writeCsv(["a"], [["+1"], ["-2"], ["@x"], ["\tx"], ["two\nlines"]]);
    expect(csv).toBe('"a"\r\n"\'+1"\r\n"\'-2"\r\n"\'@x"\r\n"\'\tx"\r\n"two\nlines"\r\n');
    expect(cellsOf(parseCsv(csv, limit))).toEqual([
      ["a"],
      ["'+1"],
      ["'-2"],
      ["'@x"],
      ["'\tx"],
      ["two\nlines"],
    ]);
  });
});
