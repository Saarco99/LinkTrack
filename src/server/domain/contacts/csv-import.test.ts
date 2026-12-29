import { describe, expect, it } from "vitest";
import {
  csvColumnAliases,
  previewContactCsv,
  type ContactCsvPreview,
  type ContactCsvPreviewResult,
  type ExistingContactKeys,
} from "./csv-import";

const noExisting: ExistingContactKeys = { email: new Set(), soundcloudUrl: new Set() };

function csv(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function previewOf(result: ContactCsvPreviewResult): ContactCsvPreview {
  if (!result.ok) throw new Error(`preview failed: ${result.error.code}`);
  return result.preview;
}

describe("csvColumnAliases", () => {
  it("gives every header alias to one field only", () => {
    const aliases = Object.values(csvColumnAliases).flat();
    expect(new Set(aliases).size).toBe(aliases.length);
  });
});

describe("previewContactCsv", () => {
  it("maps tolerant headers, normalizes rows and reports ignored columns", () => {
    const file = csv(
      // LinkTrack's own exports had a time zone until 2026-12-29.
      "﻿Artist Name,E-mail Address,SoundCloud URL,Website,Tags,Country,Time zone\r\n" +
        'Nova Lights,Nova@Example.com,soundcloud.com/Nova-Lights,https://example.com,"Techno, Warm-up",de,Europe/Berlin\r\n',
    );
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.delimiter).toBe(",");
    expect(preview.columns).toEqual([
      { header: "Artist Name", field: "name" },
      { header: "E-mail Address", field: "email" },
      { header: "SoundCloud URL", field: "soundcloudUrl" },
      { header: "Website", field: null },
      { header: "Tags", field: "tags" },
      { header: "Country", field: "country" },
      { header: "Time zone", field: null },
    ]);
    expect(preview.rows).toEqual([
      {
        row: 2,
        status: "new",
        contact: expect.objectContaining({
          name: "Nova Lights",
          email: "Nova@Example.com",
          emailNormalized: "nova@example.com",
          soundcloudUrlNormalized: "https://soundcloud.com/nova-lights",
          tags: ["techno", "warm-up"],
          country: "DE",
          role: "other",
        }),
      },
    ]);
    expect(preview.counts).toEqual({
      new: 1,
      duplicate_in_file: 0,
      matches_existing: 0,
      invalid: 0,
    });
  });

  it.each([
    ["the headers of today's export", "Priority", "How they take demos"],
    ["the headers of older exports", "Tier", "Demo policy"],
  ])("reads %s", (_, priority, demos) => {
    const file = csv(`Name,Email,${priority},${demos}\nKai Rivers,kai@example.com,A,\n`);
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.columns.map((column) => column.field)).toEqual([
      "name",
      "email",
      "tier",
      "labelDemoPolicy",
    ]);
    expect(preview.rows[0]).toMatchObject({ status: "new", contact: { tier: "A" } });
  });

  it.each(["Normal", "High", "1"])("ignores an address book's Priority column (%s)", (value) => {
    const file = csv(
      `Name,Email,Priority\nKai Rivers,kai@example.com,${value}\nA,a@example.com,A\n`,
    );
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.columns[2]).toEqual({ header: "Priority", field: null });
    expect(preview.counts).toMatchObject({ new: 2, invalid: 0 });
  });

  it("ignores Priority beside a Tier column", () => {
    const file = csv("Name,Email,Tier,Priority\nKai Rivers,kai@example.com,B,A\n");
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows[0]).toMatchObject({ status: "new", contact: { tier: "B" } });
  });

  it("reads a semicolon-delimited Excel export", () => {
    const file = csv("Name;Email;Notes\nKai Rivers;kai@example.com;Plays 1,5 h sets\n");
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.delimiter).toBe(";");
    expect(preview.rows[0]).toMatchObject({
      status: "new",
      contact: { name: "Kai Rivers", notes: "Plays 1,5 h sets" },
    });
  });

  it("joins first and last name when there is no name column", () => {
    const file = csv(
      "Email Address,First Name,Last Name\n" +
        "kai@example.com,Kai,Rivers\n" +
        "lumen@example.com,Lumen,\n",
    );
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows.map((row) => row.status === "new" && row.contact.name)).toEqual([
      "Kai Rivers",
      "Lumen",
    ]);
  });

  it("ignores first and last name columns when there is a name column", () => {
    const file = csv("Name,First Name,Email\nDJ Lumen,Lucia,lumen@example.com\n");
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.columns[1]).toEqual({ header: "First Name", field: null });
    expect(preview.rows[0]).toMatchObject({ contact: { name: "DJ Lumen" } });
  });

  it("classifies duplicates in the file and matches with existing contacts", () => {
    const file = csv(
      [
        "Name,Email,SoundCloud",
        "Nova Lights,nova@example.com,soundcloud.com/nova-lights",
        "Nova (again),NOVA@example.com,",
        "Kai Rivers,kai@example.com,https://soundcloud.com/nova-lights/tracks",
        "Lumen,lumen@example.com,soundcloud.com/lumen",
        "Orbit Label,demos@example.com,soundcloud.com/orbit-label",
        "Fresh Face,fresh@example.com,",
      ].join("\n"),
    );
    const existing: ExistingContactKeys = {
      email: new Set(["lumen@example.com", "demos@example.com"]),
      soundcloudUrl: new Set(["https://soundcloud.com/orbit-label"]),
    };
    const preview = previewOf(previewContactCsv(file, existing));
    expect(
      preview.rows.map((row) => ({
        row: row.row,
        status: row.status,
        ...(row.status === "duplicate_in_file" ? { duplicateOf: row.duplicateOf } : {}),
        ...(row.status === "matches_existing" ? { matches: row.matches } : {}),
      })),
    ).toEqual([
      { row: 2, status: "new" },
      { row: 3, status: "duplicate_in_file", duplicateOf: { row: 2, field: "email" } },
      { row: 4, status: "duplicate_in_file", duplicateOf: { row: 2, field: "soundcloudUrl" } },
      {
        row: 5,
        status: "matches_existing",
        matches: [{ field: "email", value: "lumen@example.com" }],
      },
      {
        row: 6,
        status: "matches_existing",
        matches: [
          { field: "email", value: "demos@example.com" },
          { field: "soundcloudUrl", value: "https://soundcloud.com/orbit-label" },
        ],
      },
      { row: 7, status: "new" },
    ]);
    expect(preview.counts).toEqual({
      new: 2,
      duplicate_in_file: 2,
      matches_existing: 2,
      invalid: 0,
    });
  });

  it("does not let a duplicate row hide a later, distinct row", () => {
    const file = csv(
      [
        "Name,Email,SoundCloud",
        "Nova,nova@example.com,soundcloud.com/nova",
        "Nova alt,nova@example.com,soundcloud.com/nova-alt",
        "Other,other@example.com,soundcloud.com/nova-alt",
      ].join("\n"),
    );
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows.map((row) => row.status)).toEqual(["new", "duplicate_in_file", "new"]);
  });

  it("does not register keys of invalid rows", () => {
    const file = csv("Name,Email,Country\n,nova@example.com,DE\nNova,nova@example.com,DE\n");
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows.map((row) => row.status)).toEqual(["invalid", "new"]);
  });

  it("reports invalid rows with spreadsheet row numbers and codes only", () => {
    const file = csv(
      [
        "Name,Email,SoundCloud,Country",
        "Nova Lights,nova@example,,",
        "",
        '"Kai\nRivers",kai@example.com,https://soundcloud.com/kai/secret-track/s-AbC123,Germany',
        "Lumen,,,",
      ].join("\n"),
    );
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows).toEqual([
      { row: 2, status: "invalid", errors: [{ field: "email", code: "invalid_email" }] },
      {
        row: 4,
        status: "invalid",
        errors: [
          { field: "soundcloudUrl", code: "not_a_profile" },
          { field: "country", code: "invalid_country" },
        ],
      },
      { row: 5, status: "invalid", errors: [{ field: "form", code: "no_channel" }] },
    ]);
    expect(JSON.stringify(preview.rows)).not.toContain("s-AbC123");
    expect(preview.counts.invalid).toBe(3);
  });

  it("refuses rows with extra non-blank cells, but not trailing empty ones", () => {
    const file = csv("Name,Email\nRivers, Kai,kai@example.com\nNova,nova@example.com,,\n");
    const preview = previewOf(previewContactCsv(file, noExisting));
    expect(preview.rows).toEqual([
      { row: 2, status: "invalid", errors: [{ field: "row", code: "too_many_cells" }] },
      expect.objectContaining({ row: 3, status: "new" }),
    ]);
  });

  it("treats missing trailing cells as empty", () => {
    const file = csv("Name,Email,Tags\nNova,nova@example.com\n");
    expect(previewOf(previewContactCsv(file, noExisting)).rows[0]).toMatchObject({
      status: "new",
      contact: { tags: [] },
    });
  });

  it("takes n/a and dashes in the WhatsApp column as no number", () => {
    const file = csv(
      "Name,Email,WhatsApp,Country\nKai,kai@example.com,n/a,\nNova,nova@example.com,-,\n" +
        "Lumen,,447700900123.0,GB\nMara,mara@example.com,07700 900123,\n",
    );
    const { rows } = previewOf(previewContactCsv(file, noExisting));
    expect(rows.map((row) => row.status)).toEqual(["new", "new", "new", "invalid"]);
    expect(rows[0]).toMatchObject({ contact: { whatsappNumber: null } });
    expect(rows[2]).toMatchObject({ contact: { whatsappNumber: "+447700900123" } });
  });

  it("takes Instagram as the only way to reach someone", () => {
    const file = csv("Name,Instagram,Preferred channel\nNova,@Nova.Lights,Instagram\n");
    expect(previewOf(previewContactCsv(file, noExisting)).rows[0]).toMatchObject({
      status: "new",
      contact: { instagramHandle: "nova.lights", preferredChannel: "instagram" },
    });
  });

  it("returns no rows for a file with only a header", () => {
    const preview = previewOf(previewContactCsv(csv("Name,Email\n"), noExisting));
    expect(preview.rows).toEqual([]);
  });

  describe("file errors", () => {
    it("refuses a file over the byte limit before reading it", () => {
      expect(
        previewContactCsv(csv("Name,Email\n"), noExisting, { maxBytes: 5, maxRows: 10 }),
      ).toEqual({ ok: false, error: { code: "file_too_large", maxBytes: 5 } });
    });

    it("refuses more data rows than the limit, not counting the header or blank lines", () => {
      const limits = { maxBytes: 1_000, maxRows: 2 };
      const rows = ["Name,Email", "A,a@example.com", "", "B,b@example.com"];
      expect(previewContactCsv(csv(rows.join("\n")), noExisting, limits).ok).toBe(true);
      expect(
        previewContactCsv(csv([...rows, "C,c@example.com"].join("\n")), noExisting, limits),
      ).toEqual({ ok: false, error: { code: "too_many_rows", maxRows: 2 } });
    });

    it.each([
      ["an empty file", csv(""), { code: "empty_file" }],
      ["blank lines only", csv("\n \n,,\n"), { code: "empty_file" }],
      [
        "an .xlsx file",
        new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]),
        { code: "spreadsheet_file" },
      ],
      [
        "a Windows-1252 file",
        new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0xe9]),
        { code: "invalid_encoding" },
      ],
      [
        "an unterminated quote",
        csv('Name,Email\n"Nova,nova@example.com\n'),
        { code: "unterminated_quote", row: 2 },
      ],
      [
        "no name column",
        csv("Email,SoundCloud\nnova@example.com,\n"),
        { code: "missing_name_column" },
      ],
      ["no channel column", csv("Name,Country\nNova,DE\n"), { code: "missing_channel_column" }],
      [
        "two email columns",
        csv("Name,Email,E-mail\n"),
        { code: "duplicate_column", field: "email" },
      ],
      [
        "a data row instead of a header",
        csv("Nova Lights,nova@example.com\n"),
        { code: "missing_name_column" },
      ],
    ])("refuses %s", (_, file, error) => {
      expect(previewContactCsv(file, noExisting)).toEqual({ ok: false, error });
    });
  });
});
