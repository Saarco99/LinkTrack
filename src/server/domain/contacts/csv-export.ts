import { writeCsv } from "../csv";
import type { ContactInput } from "./contact-input";
import type { CsvColumnField } from "./csv-import";

/** A contact as the export writes it: the fields the import reads, plus its bell and opt-out. */
export type ExportedContact = Omit<ContactInput, "emailNormalized" | "soundcloudUrlNormalized"> & {
  /** "Tell me when they listen". */
  hasBell: boolean;
  optedOut: boolean;
};

/*
 * Header names are a file format, not copy: each one is a name the CSV import
 * recognizes (csvColumnAliases), so an exported file can be imported again.
 * Translating them would break that, so they stay in English like the
 * import's list of recognised columns.
 */
const importColumns = [
  ["Name", "name"],
  ["Nickname", "alias"],
  ["Role", "role"],
  ["Email", "email"],
  ["SoundCloud", "soundcloudUrl"],
  ["Trackstack", "trackstackInboxUrl"],
  ["Instagram", "instagramHandle"],
  ["WhatsApp", "whatsappNumber"],
  ["Country", "country"],
  ["Genres", "genres"],
  ["Lists", "tags"],
  ["Priority", "tier"],
  ["Preferred channel", "preferredChannel"],
  ["How they take demos", "labelDemoPolicy"],
  ["Notes", "notes"],
  ["Do not contact", "doNotContact"],
] as const satisfies readonly (readonly [string, CsvColumnField])[];

/** The import ignores these two. An opt-out is the recipient's to give. */
const STATUS_HEADERS = ["Tell me when they listen", "Opted out"] as const;

export const contactCsvHeaders: readonly string[] = [
  ...importColumns.map(([header]) => header),
  ...STATUS_HEADERS,
];

const yesNo = (value: boolean) => (value ? "yes" : "no");

/** One row, in `contactCsvHeaders` order, with values in the forms the import accepts. */
export function contactCsvRow(contact: ExportedContact): string[] {
  return [
    contact.name,
    contact.alias ?? "",
    contact.role,
    contact.email ?? "",
    contact.soundcloudUrl ?? "",
    contact.trackstackInboxUrl ?? "",
    contact.instagramHandle ?? "",
    contact.whatsappNumber ?? "",
    contact.country ?? "",
    // Stored labels never contain a separator, so the import splits them back exactly.
    contact.genres.join(", "),
    contact.tags.join(", "),
    contact.tier ?? "",
    contact.preferredChannel ?? "",
    contact.labelDemoPolicy ?? "",
    contact.notes ?? "",
    yesNo(contact.doNotContact),
    yesNo(contact.hasBell),
    yesNo(contact.optedOut),
  ];
}

export function contactsCsv(contacts: readonly ExportedContact[]): string {
  return writeCsv(contactCsvHeaders, contacts.map(contactCsvRow));
}
