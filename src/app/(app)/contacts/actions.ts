"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { readForm, type FormState, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import {
  contactFields,
  parseContactInput,
  type ContactFieldError,
} from "@/server/domain/contacts/contact-input";
import { contactCsvLimits } from "@/server/domain/contacts/csv-import";
import {
  createContact,
  eraseContact,
  setContactArchived,
  updateContact,
  type ContactSaveResult,
} from "@/server/repositories/contacts";
import { importContacts, previewContactImport } from "@/server/services/contact-import";
import type { ImportState } from "./import/state";

// Bound ids come back from the browser, so they are checked like any input.
// The repositories scope every query to the member's workspace on top of this.
const idSchema = z.uuid();

function invalid(values: FormValues, errors: ContactFieldError[]): FormState {
  const fieldErrors: Record<string, string> = {};
  let formError: string | undefined;
  for (const { field, code } of errors) {
    if (field === "form") formError ??= code;
    else fieldErrors[field] ??= code;
  }
  return { status: "error", values, fieldErrors, formError };
}

function saveFailed(
  values: FormValues,
  result: Exclude<ContactSaveResult, { ok: true }>,
): FormState {
  if (result.error === "not_found") {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const code = result.field === "email" ? "duplicate_email" : "duplicate_soundcloud";
  return { status: "error", values, fieldErrors: { [result.field]: code } };
}

export async function createContactAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, contactFields);
  const parsed = parseContactInput(input);
  if (!parsed.ok) return invalid(values, parsed.errors);
  const saved = await createContact(membership.workspaceId, parsed.contact);
  if (!saved.ok) return saveFailed(values, saved);
  redirect(`/contacts/${saved.id}`);
}

export async function updateContactAction(
  contactId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, contactFields);
  if (!idSchema.safeParse(contactId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const parsed = parseContactInput(input);
  if (!parsed.ok) return invalid(values, parsed.errors);
  const saved = await updateContact(membership.workspaceId, contactId, parsed.contact);
  if (!saved.ok) return saveFailed(values, saved);
  refresh();
  return { status: "saved" };
}

export async function setContactArchivedAction(
  contactId: string,
  archived: boolean,
): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(contactId).success || typeof archived !== "boolean") return;
  await setContactArchived(membership.workspaceId, contactId, archived);
  refresh();
}

export async function eraseContactAction(
  contactId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  if (formData.get("confirm") !== "on") {
    return { status: "error", values: {}, fieldErrors: { confirm: "confirm_required" } };
  }
  const erased =
    idSchema.safeParse(contactId).success &&
    (await eraseContact(membership.workspaceId, contactId, user.id));
  if (!erased) return { status: "error", values: {}, fieldErrors: {}, formError: "not_found" };
  redirect("/contacts?erased=1");
}

/**
 * Checks an uploaded CSV file (`intent=preview`) or imports its new rows
 * (`intent=import`). The import reads the file again rather than trusting the
 * preview, because contacts may have changed in between.
 */
export async function contactImportAction(
  _previous: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const { membership } = await requireMember();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { status: "error", error: { code: "no_file" } };
  }
  // Checked before reading, so an oversized upload is never held in memory.
  if (file.size > contactCsvLimits.maxBytes) {
    return {
      status: "error",
      error: { code: "file_too_large", maxBytes: contactCsvLimits.maxBytes },
    };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (formData.get("intent") === "import") {
    const result = await importContacts(membership.workspaceId, bytes);
    if (!result.ok) return { status: "error", error: result.error };
    refresh();
    return { status: "imported", imported: result.imported, skipped: result.skipped };
  }
  const result = await previewContactImport(membership.workspaceId, bytes);
  if (!result.ok) return { status: "error", error: result.error };
  return { status: "preview", fileName: file.name, preview: result.preview };
}
