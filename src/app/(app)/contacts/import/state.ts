import type { ContactCsvFileError } from "@/server/domain/contacts/csv-import";
import type { ImportPreview } from "@/server/services/contact-import";

/** What the import form shows: nothing yet, a problem, a preview, or the result. */
export type ImportState =
  | { status: "idle" }
  | { status: "error"; error: ContactCsvFileError | { code: "no_file" } }
  | { status: "preview"; fileName: string; preview: ImportPreview }
  | { status: "imported"; imported: number; skipped: number };

export const idleImportState: ImportState = { status: "idle" };
