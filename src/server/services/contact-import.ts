import "server-only";
import {
  previewContactCsv,
  type ContactCsvFileError,
  type ContactCsvRowStatus,
  type CsvColumn,
  type CsvRowError,
  type DedupeField,
} from "@/server/domain/contacts/csv-import";
import { existingContactKeys, insertContacts } from "@/server/repositories/contacts";

/** Rows shown in a preview; the counts always cover the whole file. */
export const PREVIEW_ROW_LIMIT = { attention: 200, sample: 20 } as const;

export type ImportAttentionRow =
  | { row: number; status: "invalid"; errors: CsvRowError[] }
  | { row: number; status: "duplicate_in_file"; name: string; duplicateOfRow: number }
  | { row: number; status: "matches_existing"; name: string; fields: DedupeField[] };

export interface ImportSampleRow {
  row: number;
  name: string;
  email: string | null;
  soundcloudUrl: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
}

/** What the artist reviews before importing. Small enough to send to the browser. */
export interface ImportPreview {
  counts: Record<ContactCsvRowStatus, number>;
  columns: CsvColumn[];
  /** The first rows that will be added. */
  sample: ImportSampleRow[];
  /** Rows that will not be added, and why. */
  attention: ImportAttentionRow[];
  /** Attention rows left out of `attention`. */
  moreAttention: number;
}

export type ImportPreviewResult =
  { ok: true; preview: ImportPreview } | { ok: false; error: ContactCsvFileError };

export type ImportResult =
  { ok: true; imported: number; skipped: number } | { ok: false; error: ContactCsvFileError };

async function readFile(workspaceId: string, file: Uint8Array) {
  return previewContactCsv(file, await existingContactKeys(workspaceId));
}

/** Classifies every row of an uploaded file against the workspace's contacts. */
export async function previewContactImport(
  workspaceId: string,
  file: Uint8Array,
): Promise<ImportPreviewResult> {
  const result = await readFile(workspaceId, file);
  if (!result.ok) return result;
  const { counts, columns, rows } = result.preview;

  const sample: ImportSampleRow[] = [];
  const attention: ImportAttentionRow[] = [];
  let moreAttention = 0;
  for (const row of rows) {
    if (row.status === "new") {
      if (sample.length < PREVIEW_ROW_LIMIT.sample) {
        sample.push({
          row: row.row,
          name: row.contact.name,
          email: row.contact.email,
          soundcloudUrl: row.contact.soundcloudUrl,
          trackstackInboxUrl: row.contact.trackstackInboxUrl,
          instagramHandle: row.contact.instagramHandle,
          whatsappNumber: row.contact.whatsappNumber,
        });
      }
      continue;
    }
    if (attention.length >= PREVIEW_ROW_LIMIT.attention) {
      moreAttention += 1;
      continue;
    }
    if (row.status === "invalid") {
      attention.push({ row: row.row, status: "invalid", errors: row.errors });
    } else if (row.status === "duplicate_in_file") {
      attention.push({
        row: row.row,
        status: "duplicate_in_file",
        name: row.contact.name,
        duplicateOfRow: row.duplicateOf.row,
      });
    } else {
      attention.push({
        row: row.row,
        status: "matches_existing",
        name: row.contact.name,
        fields: row.matches.map((match) => match.field),
      });
    }
  }
  return { ok: true, preview: { counts, columns, sample, attention, moreAttention } };
}

/**
 * Reads the file again against the contacts as they are now and adds the new
 * rows. Existing contacts are never changed: a row that matches one is skipped.
 */
export async function importContacts(workspaceId: string, file: Uint8Array): Promise<ImportResult> {
  const result = await readFile(workspaceId, file);
  if (!result.ok) return result;
  const contacts = result.preview.rows.flatMap((row) =>
    row.status === "new" ? [row.contact] : [],
  );
  const imported = await insertContacts(workspaceId, contacts);
  return { ok: true, imported, skipped: result.preview.rows.length - imported };
}
