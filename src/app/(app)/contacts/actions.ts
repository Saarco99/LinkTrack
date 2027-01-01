"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { readForm, type FormState, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { calendarDaySchema } from "@/server/domain/calendar-day";
import { endOfLocalDay } from "@/server/domain/send-window";
import { markAssistedSent } from "@/server/repositories/assisted-queue";
import {
  contactFormFields,
  parseContactInput,
  type ContactFieldError,
} from "@/server/domain/contacts/contact-input";
import { contactCsvLimits } from "@/server/domain/contacts/csv-import";
import {
  soundCloudAvatarUrl,
  type SoundCloudProfile,
} from "@/server/domain/contacts/soundcloud-profile";
import { rewriteSharedDrafts } from "@/server/repositories/campaigns";
import { setContactBell } from "@/server/repositories/contact-bell";
import { dismissDuplicatePair } from "@/server/repositories/contact-duplicates";
import {
  createContact,
  eraseContact,
  setContactArchived,
  updateContact,
  type ContactSaveResult,
} from "@/server/repositories/contacts";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import {
  catalogStatusOf,
  copyCatalogLink,
  newCatalogLink,
  setCatalogEnd,
  setCatalogTurnedOff,
  type CopyCatalogLinkResult,
} from "@/server/services/catalog";
import { importContacts, previewContactImport } from "@/server/services/contact-import";
import { mergeContacts } from "@/server/services/contact-merge";
import { expandSoundCloudLink, lookupSoundCloudProfile } from "@/server/services/soundcloud";
import type { ImportState } from "./import/state";
import type { ContactFormState } from "./contact-form";

// Bound ids come back from the browser, so they are checked like any input.
// The repositories scope every query to the member's workspace on top of this.
const idSchema = z.uuid();

function invalid(values: FormValues, errors: ContactFieldError[]): ContactFormState {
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
): ContactFormState {
  if (result.error === "not_found") {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const code = result.field === "email" ? "duplicate_email" : "duplicate_soundcloud";
  return { status: "error", values, fieldErrors: { [result.field]: code } };
}

/**
 * The picture the profile lookup found. It comes back from the browser, so
 * only a SoundCloud avatar URL is kept; anything else is dropped.
 */
function avatarFrom(formData: FormData): string | null {
  const value = formData.get("soundcloudAvatarUrl");
  return typeof value === "string" ? soundCloudAvatarUrl(value) : null;
}

/** A link shared from the SoundCloud app becomes the full profile link first. */
async function withExpandedSoundCloud<T extends Record<string, unknown>>(input: T): Promise<T> {
  const value = input.soundcloudUrl;
  if (typeof value !== "string" || value.trim() === "") return input;
  return { ...input, soundcloudUrl: await expandSoundCloudLink(value) };
}

export async function createContactAction(
  _previous: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, contactFormFields);
  const parsed = parseContactInput(await withExpandedSoundCloud(input));
  if (!parsed.ok) return invalid(values, parsed.errors);
  const saved = await createContact(membership.workspaceId, {
    ...parsed.contact,
    soundcloudAvatarUrl: avatarFrom(formData),
  });
  if (!saved.ok) return saveFailed(values, saved);
  redirect(`/contacts/${saved.id}`);
}

export async function updateContactAction(
  contactId: string,
  _previous: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, contactFormFields);
  if (!idSchema.safeParse(contactId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const parsed = parseContactInput(await withExpandedSoundCloud(input));
  if (!parsed.ok) return invalid(values, parsed.errors);
  const saved = await updateContact(
    membership.workspaceId,
    contactId,
    { ...parsed.contact, soundcloudAvatarUrl: avatarFrom(formData) },
    user.id,
  );
  if (!saved.ok) return saveFailed(values, saved);
  await rewriteSharedDrafts(membership.workspaceId, { contactId });
  refresh();
  return { status: "saved", heldEmails: saved.heldEmails ?? 0 };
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

export type ProfileLookupState =
  { status: "found"; profile: SoundCloudProfile } | { status: "error"; code: string };

/** Who is behind a SoundCloud profile link: name and picture, from SoundCloud's oEmbed. */
export async function lookupSoundCloudProfileAction(url: unknown): Promise<ProfileLookupState> {
  await requireMember();
  const parsed = z.string().trim().min(1).max(500).safeParse(url);
  if (!parsed.success) return { status: "error", code: "invalid_url" };
  const result = await lookupSoundCloudProfile(parsed.data);
  return result.ok
    ? { status: "found", profile: result.profile }
    : { status: "error", code: result.error };
}

/**
 * Merges one contact of a pair into the other (`keep` in the form names the
 * one to keep) once the artist ticked the confirmation. Opt-outs carry over;
 * see mergeContacts.
 */
export async function mergeContactsAction(
  first: string,
  second: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const keepId = formData.get("keep");
  const values = { keep: typeof keepId === "string" ? keepId : "" };
  if (keepId !== first && keepId !== second) {
    return { status: "error", values, fieldErrors: { keep: "required" } };
  }
  if (formData.get("confirm") !== "on") {
    return { status: "error", values, fieldErrors: { confirm: "confirm_required" } };
  }
  const otherId = keepId === first ? second : first;
  if (!idSchema.safeParse(keepId).success || !idSchema.safeParse(otherId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  }
  const result = await mergeContacts(membership.workspaceId, keepId, otherId, user.id);
  if (!result.ok) return { status: "error", values: {}, fieldErrors: {}, formError: "not_found" };
  await rewriteSharedDrafts(membership.workspaceId, { contactId: keepId });
  redirect(`/contacts/${keepId}?merged=1`);
}

/** "Not the same person": the pair stops showing up as a possible duplicate. */
export async function dismissDuplicateAction(first: string, second: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(first).success || !idSchema.safeParse(second).success) return;
  await dismissDuplicatePair(membership.workspaceId, first, second);
  refresh();
}

/** The contact is the workspace's: the catalog rows are made for it on demand. */
async function catalogContact(
  contactId: unknown,
): Promise<{ workspaceId: string; contactId: string } | null> {
  const { membership } = await requireMember();
  const parsed = idSchema.safeParse(contactId);
  if (!parsed.success) return null;
  const status = await catalogStatusOf(membership.workspaceId, parsed.data);
  return status && { workspaceId: membership.workspaceId, contactId: parsed.data };
}

/** "Turn off for this person" and back on. Open to every plan: it only closes a page. */
export async function setCatalogTurnedOffAction(contactId: string, off: boolean): Promise<void> {
  const found = await catalogContact(contactId);
  if (!found || typeof off !== "boolean") return;
  await setCatalogTurnedOff(found.workspaceId, found.contactId, off);
  refresh();
}

const endDateSchema = z.union([z.literal(""), calendarDaySchema]);

/** The last day their page opens, or none. The page closes when that day ends on the artist's clock. */
export async function setCatalogEndAction(contactId: string, formData: FormData): Promise<void> {
  const found = await catalogContact(contactId);
  const parsed = endDateSchema.safeParse(formData.get("endsOn"));
  if (!found || !parsed.success) return;
  const endsAt =
    parsed.data === ""
      ? null
      : endOfLocalDay(parsed.data, await getWorkspaceTimeZone(found.workspaceId));
  await setCatalogEnd(found.workspaceId, found.contactId, endsAt);
  refresh();
}

/** The person's catalog address, for the artist to send by hand. Never logged. */
export async function copyCatalogLinkAction(contactId: string): Promise<CopyCatalogLinkResult> {
  const found = await catalogContact(contactId);
  if (!found) return { ok: false, error: "not_found" };
  return copyCatalogLink(found.workspaceId, found.contactId);
}

/** Closes the old address for good; the next message or copy makes a new one. */
export async function newCatalogLinkAction(contactId: string): Promise<void> {
  const found = await catalogContact(contactId);
  if (!found) return;
  await newCatalogLink(found.workspaceId, found.contactId);
  refresh();
}

/** "Tell me when they listen", from the contact's page and from the people of a campaign. */
export async function setContactBellAction(contactId: unknown, on: unknown): Promise<boolean> {
  const { membership } = await requireMember();
  const parsed = z.object({ contactId: idSchema, on: z.boolean() }).safeParse({ contactId, on });
  if (!parsed.success) return false;
  const { contactId: id, on: isOn } = parsed.data;
  const saved = await setContactBell(membership.workspaceId, id, isOn);
  refresh();
  return saved;
}

/** "Yes, mark as sent", when the link of a message sent by hand was opened. */
export async function markOpenedSentAction(contactId: string, messageId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!z.uuid().safeParse(messageId).success) return;
  await markAssistedSent(membership.workspaceId, messageId, user.id);
  revalidatePath(`/contacts/${contactId}`);
}
