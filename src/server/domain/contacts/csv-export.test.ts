import { describe, expect, it } from "vitest";
import { parseCsv } from "../csv";
import { contactCsvHeaders, contactCsvRow, contactsCsv, type ExportedContact } from "./csv-export";
import { previewContactCsv, type ExistingContactKeys } from "./csv-import";

const noExisting: ExistingContactKeys = { email: new Set(), soundcloudUrl: new Set() };

const nova: ExportedContact = {
  name: "Nova Lights",
  alias: "NL",
  role: "dj",
  email: "nova@example.com",
  soundcloudUrl: "https://soundcloud.com/nova-lights",
  trackstackInboxUrl: null,
  instagramHandle: "nova.lights",
  whatsappNumber: "+447700900123",
  country: "DE",
  genres: ["techno", "house"],
  tags: ["berlin djs", "radio"],
  tier: "A",
  preferredChannel: "email",
  labelDemoPolicy: null,
  notes: "Met at ADE.\nPrefers short intros.",
  doNotContact: false,
  hasBell: true,
  optedOut: true,
};

describe("contactCsvRow", () => {
  it("writes one cell per header, in the forms the import reads", () => {
    const row = contactCsvRow(nova);
    expect(row).toHaveLength(contactCsvHeaders.length);
    expect(
      Object.fromEntries(contactCsvHeaders.map((header, index) => [header, row[index]])),
    ).toEqual({
      Name: "Nova Lights",
      Nickname: "NL",
      Role: "dj",
      Email: "nova@example.com",
      SoundCloud: "https://soundcloud.com/nova-lights",
      Trackstack: "",
      Instagram: "nova.lights",
      WhatsApp: "+447700900123",
      Country: "DE",
      Genres: "techno, house",
      Lists: "berlin djs, radio",
      Priority: "A",
      "Preferred channel": "email",
      "How they take demos": "",
      Notes: "Met at ADE.\nPrefers short intros.",
      "Do not contact": "no",
      "Tell me when they listen": "yes",
      "Opted out": "yes",
    });
  });
});

describe("contactsCsv", () => {
  it("neutralizes cells that a spreadsheet would run as a formula", () => {
    const csv = contactsCsv([{ ...nova, name: '=HYPERLINK("x")', notes: "@everyone" }]);
    const parsed = parseCsv(csv, { maxRecords: 10 });
    if (!parsed.ok) throw new Error(parsed.error.code);
    const cells = parsed.records[1]?.cells ?? [];
    expect(cells[0]).toBe('\'=HYPERLINK("x")');
    expect(cells[contactCsvHeaders.indexOf("Notes")]).toBe("'@everyone");
  });

  it("can be imported again: every column but the bell and the opt-out is recognised", () => {
    const csv = contactsCsv([
      nova,
      {
        ...nova,
        name: "Echo",
        email: null,
        soundcloudUrl: null,
        preferredChannel: "instagram",
        instagramHandle: "echo",
        tags: [],
        genres: [],
        doNotContact: true,
        optedOut: false,
      },
    ]);
    const result = previewContactCsv(new TextEncoder().encode(csv), noExisting);
    if (!result.ok) throw new Error(result.error.code);
    const { columns, rows } = result.preview;
    expect(columns.map((column) => column.field)).toEqual([
      "name",
      "alias",
      "role",
      "email",
      "soundcloudUrl",
      "trackstackInboxUrl",
      "instagramHandle",
      "whatsappNumber",
      "country",
      "genres",
      "tags",
      "tier",
      "preferredChannel",
      "labelDemoPolicy",
      "notes",
      "doNotContact",
      null,
      null,
    ]);
    expect(rows.map((row) => row.status)).toEqual(["new", "new"]);
    const [first, second] = rows;
    if (first?.status !== "new" || second?.status !== "new") throw new Error("not new");
    expect({ ...first.contact, hasBell: true, optedOut: true }).toEqual({
      ...nova,
      emailNormalized: "nova@example.com",
      soundcloudUrlNormalized: "https://soundcloud.com/nova-lights",
    });
    expect(second.contact).toMatchObject({ name: "Echo", tags: [], doNotContact: true });
  });
});
