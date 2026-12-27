import { decodeCsv, parseCsv, type CsvDelimiter } from "../csv";
import {
  parseContactInput,
  type ContactField,
  type ContactFieldError,
  type ContactInput,
} from "./contact-input";
import { normalizeSingleLineText } from "./normalize";

/**
 * Upper bounds for one import. Artists send 10–100 promos per track, so 5,000
 * contacts is far beyond a real list, and 1 MB holds that many rows. The file
 * arrives through a Server Action, whose request body Next.js caps at 1 MiB
 * by default; 1,000,000 bytes leaves room for the multipart overhead, so the
 * cap stays the same for every other action. Callers should also check the
 * upload's size before reading it.
 */
export const contactCsvLimits = { maxBytes: 1_000_000, maxRows: 5_000 } as const;
export type ContactCsvLimits = { maxBytes: number; maxRows: number };

/** First and last name are joined into `name` when the file has no name column. */
export type CsvColumnField = ContactField | "firstName" | "lastName";

/**
 * Header names each column is recognized by, compared without case, accents,
 * spaces or punctuation, so "E-mail", "Email Address" and "email_address" all
 * match. Ambiguous names such as "Type" or "Label" are left out on purpose: a
 * wrong guess would fail every row instead of ignoring one column.
 */
export const csvColumnAliases: Readonly<Record<CsvColumnField, readonly string[]>> = {
  name: ["name", "fullname", "contactname", "displayname", "artist", "artistname", "djname"],
  firstName: ["firstname", "givenname"],
  lastName: ["lastname", "surname", "familyname"],
  alias: ["alias", "aka", "nickname"],
  role: ["role", "contactrole", "contacttype"],
  // "E-mail 1 - Value" is the Google Contacts export.
  email: ["email", "emailaddress", "mail", "email1", "email1value"],
  soundcloudUrl: ["soundcloud", "soundcloudurl", "soundcloudprofile", "soundcloudlink", "sc"],
  trackstackInboxUrl: [
    "trackstack",
    "trackstackinbox",
    "trackstackurl",
    "trackstacklink",
    "trackstackinboxurl",
    "trackstackinboxlink",
  ],
  instagramHandle: ["instagram", "instagramhandle", "instagramurl", "instagramusername", "ig"],
  // Not "Phone": most address books keep numbers there without a country code,
  // and refusing those would fail rows that import fine today.
  whatsappNumber: ["whatsapp", "whatsappnumber", "whatsappphone", "wa"],
  country: ["country", "countrycode"],
  timezone: ["timezone", "tz"],
  genres: ["genre", "genres", "style", "styles"],
  tags: ["tag", "tags", "list", "lists"],
  // "Priority", as the export says it, is read by priorityColumn.
  tier: ["tier"],
  preferredChannel: ["preferredchannel", "channel"],
  // Older exports say "Demo policy".
  labelDemoPolicy: ["howtheytakedemos", "demopolicy", "labeldemopolicy", "submissionpolicy"],
  notes: ["note", "notes", "comment", "comments"],
  doNotContact: ["donotcontact", "dnc"],
};

function headerKey(header: string): string {
  return header
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const fieldByHeaderKey: ReadonlyMap<string, CsvColumnField> = new Map(
  Object.entries(csvColumnAliases).flatMap(([field, aliases]) =>
    aliases.map((alias) => [alias, field as CsvColumnField] as const),
  ),
);

/** Each column of the file and the field it fills; `null` means it is ignored. */
export type CsvColumn = { header: string; field: CsvColumnField | null };

export type DedupeField = "email" | "soundcloudUrl";

/** Normalized keys of the workspace's existing contacts, per de-duplication column. */
export type ExistingContactKeys = Readonly<Record<DedupeField, ReadonlySet<string>>>;

export type CsvRowError = ContactFieldError | { field: "row"; code: "too_many_cells" };

export type ContactCsvRow =
  | { row: number; status: "new"; contact: ContactInput }
  | {
      row: number;
      status: "duplicate_in_file";
      contact: ContactInput;
      duplicateOf: { row: number; field: DedupeField };
    }
  | {
      row: number;
      status: "matches_existing";
      contact: ContactInput;
      matches: { field: DedupeField; value: string }[];
    }
  | { row: number; status: "invalid"; errors: CsvRowError[] };

export type ContactCsvRowStatus = ContactCsvRow["status"];

export type ContactCsvPreview = {
  delimiter: CsvDelimiter;
  columns: CsvColumn[];
  rows: ContactCsvRow[];
  counts: Record<ContactCsvRowStatus, number>;
};

export type ContactCsvFileError =
  | { code: "file_too_large"; maxBytes: number }
  | { code: "spreadsheet_file" }
  | { code: "invalid_encoding" }
  | { code: "empty_file" }
  | { code: "unterminated_quote"; row: number }
  | { code: "too_many_rows"; maxRows: number }
  | { code: "missing_name_column" }
  | { code: "missing_channel_column" }
  | { code: "duplicate_column"; field: CsvColumnField };

export type ContactCsvPreviewResult =
  { ok: true; preview: ContactCsvPreview } | { ok: false; error: ContactCsvFileError };

/**
 * The column that holds contact priorities under the name "Priority". Address
 * books have a column with that name too, often "Normal" in every row, so it
 * counts only when every filled cell is an A, B or C. Otherwise it is ignored
 * like any unknown column, instead of failing every row.
 */
function priorityColumn(headers: string[], records: readonly { cells: string[] }[]): number | null {
  const keys = headers.map((header) => headerKey(normalizeSingleLineText(header)));
  const index = keys.indexOf("priority");
  if (index === -1 || keys.includes("tier") || keys.lastIndexOf("priority") !== index) return null;
  const isPriority = ({ cells }: { cells: string[] }) => /^\s*[abc]?\s*$/i.test(cells[index] ?? "");
  return records.every(isPriority) ? index : null;
}

function mapColumns(
  headers: string[],
  records: readonly { cells: string[] }[],
): { ok: true; columns: CsvColumn[] } | { ok: false; error: ContactCsvFileError } {
  const priority = priorityColumn(headers, records);
  const columns = headers.map((raw, index): CsvColumn => {
    const header = normalizeSingleLineText(raw);
    if (index === priority) return { header, field: "tier" };
    return { header, field: fieldByHeaderKey.get(headerKey(header)) ?? null };
  });

  const seen = new Set<CsvColumnField>();
  for (const { field } of columns) {
    if (field === null) continue;
    if (seen.has(field)) return { ok: false, error: { code: "duplicate_column", field } };
    seen.add(field);
  }

  if (seen.has("name")) {
    for (const column of columns) {
      if (column.field === "firstName" || column.field === "lastName") column.field = null;
    }
  } else if (!seen.has("firstName") && !seen.has("lastName")) {
    return { ok: false, error: { code: "missing_name_column" } };
  }
  const channelColumns = [
    "email",
    "soundcloudUrl",
    "trackstackInboxUrl",
    "instagramHandle",
    "whatsappNumber",
  ] as const;
  if (!channelColumns.some((field) => seen.has(field))) {
    return { ok: false, error: { code: "missing_channel_column" } };
  }
  return { ok: true, columns };
}

/** What people write in a column of numbers for someone without one. */
const NO_NUMBER = /^\s*(?:-+|\u2013|\u2014|0|n\/?a|none|no)\s*$/i;

function rowInput(columns: CsvColumn[], cells: string[]): Record<string, string> {
  const input: Record<string, string> = {};
  const nameParts: string[] = [];
  columns.forEach((column, index) => {
    const cell = cells[index] ?? "";
    if (column.field === "firstName" || column.field === "lastName") nameParts.push(cell);
    else if (column.field === "whatsappNumber")
      input[column.field] = NO_NUMBER.test(cell) ? "" : cell;
    else if (column.field !== null) input[column.field] = cell;
  });
  if (input.name === undefined) {
    input.name = nameParts.filter((part) => part.trim() !== "").join(" ");
  }
  return input;
}

function dedupeKeys(contact: ContactInput): { field: DedupeField; value: string }[] {
  const keys: { field: DedupeField; value: string }[] = [];
  if (contact.emailNormalized !== null) {
    keys.push({ field: "email", value: contact.emailNormalized });
  }
  if (contact.soundcloudUrlNormalized !== null) {
    keys.push({ field: "soundcloudUrl", value: contact.soundcloudUrlNormalized });
  }
  return keys;
}

/**
 * Reads an uploaded contact CSV and classifies every non-blank row, without
 * I/O. The caller passes the normalized keys of existing contacts.
 *
 * - `invalid`: per-field error codes and the spreadsheet row number. Error
 *   objects never contain cell values.
 * - `duplicate_in_file`: same email or SoundCloud URL as an earlier valid row.
 *   Its keys are not registered, so it never hides a later, distinct row.
 * - `matches_existing`: shares a key with an existing contact; `matches` lists
 *   every key that matched, which can point at two different contacts.
 * - `new`: every `new` row can be inserted together without breaking the
 *   unique keys.
 *
 * Suppression is not checked here: opted-out people may stay in the address
 * book, and suppression is enforced when recipients are selected and sent to.
 */
export function previewContactCsv(
  file: Uint8Array,
  existing: ExistingContactKeys,
  limits: ContactCsvLimits = contactCsvLimits,
): ContactCsvPreviewResult {
  if (file.byteLength > limits.maxBytes) {
    return { ok: false, error: { code: "file_too_large", maxBytes: limits.maxBytes } };
  }
  const decoded = decodeCsv(file);
  if (!decoded.ok) return { ok: false, error: { code: decoded.error } };

  const parsed = parseCsv(decoded.text, { maxRecords: limits.maxRows + 1 });
  if (!parsed.ok) {
    return {
      ok: false,
      error:
        parsed.error.code === "too_many_records"
          ? { code: "too_many_rows", maxRows: limits.maxRows }
          : parsed.error,
    };
  }

  const [header, ...records] = parsed.records;
  if (header === undefined) return { ok: false, error: { code: "empty_file" } };
  const mapped = mapColumns(header.cells, records);
  if (!mapped.ok) return mapped;
  const { columns } = mapped;

  const firstRowByKey: Record<DedupeField, Map<string, number>> = {
    email: new Map(),
    soundcloudUrl: new Map(),
  };
  const rows: ContactCsvRow[] = [];

  for (const { row, cells } of records) {
    // Extra non-blank cells usually mean an unquoted delimiter shifted the
    // columns, so every value after it would land in the wrong field.
    if (cells.slice(columns.length).some((cell) => cell.trim() !== "")) {
      rows.push({ row, status: "invalid", errors: [{ field: "row", code: "too_many_cells" }] });
      continue;
    }
    const result = parseContactInput(rowInput(columns, cells));
    if (!result.ok) {
      rows.push({ row, status: "invalid", errors: result.errors });
      continue;
    }

    const { contact } = result;
    const keys = dedupeKeys(contact);
    const duplicateOf = keys
      .map(({ field, value }) => ({ field, row: firstRowByKey[field].get(value) }))
      .find((match): match is { field: DedupeField; row: number } => match.row !== undefined);
    if (duplicateOf) {
      rows.push({ row, status: "duplicate_in_file", contact, duplicateOf });
      continue;
    }

    for (const { field, value } of keys) firstRowByKey[field].set(value, row);
    const matches = keys.filter(({ field, value }) => existing[field].has(value));
    rows.push(
      matches.length > 0
        ? { row, status: "matches_existing", contact, matches }
        : { row, status: "new", contact },
    );
  }

  const counts: Record<ContactCsvRowStatus, number> = {
    new: 0,
    duplicate_in_file: 0,
    matches_existing: 0,
    invalid: 0,
  };
  for (const { status } of rows) counts[status] += 1;

  return { ok: true, preview: { delimiter: parsed.delimiter, columns, rows, counts } };
}
