"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { SUPPORT_ENTRY_FIELDS, supportEntryInputSchema } from "@/server/domain/support-log";
import { REPORT_LINK_FIELDS, reportLinkInputSchema } from "@/server/domain/track-report";
import {
  createSupportEntry,
  deleteSupportEntry,
  updateSupportEntry,
} from "@/server/repositories/support-log";
import { revokeReportLink } from "@/server/repositories/track-reports";
import { createReportLink } from "@/server/services/track-report";

// Bound ids come back from the browser, so they are checked like any input.
// The repositories scope every query to the member's workspace on top of this.
const idSchema = z.uuid();
const notFound: FormState = { status: "error", values: {}, fieldErrors: {}, formError: "notFound" };

/** Adds a play to the support log, or saves an edited one when `entryId` is set. */
export async function saveSupportEntryAction(
  trackId: string,
  entryId: string | null,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return notFound;
  if (entryId !== null && !idSchema.safeParse(entryId).success) return notFound;
  const { values, input } = readForm(formData, SUPPORT_ENTRY_FIELDS);
  const parsed = supportEntryInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const saved =
    entryId === null
      ? await createSupportEntry(membership.workspaceId, trackId, parsed.data)
      : await updateSupportEntry(membership.workspaceId, trackId, entryId, parsed.data);
  if (!saved.ok) {
    return saved.error === "contact"
      ? { status: "error", values, fieldErrors: { contactId: "contact" } }
      : { status: "error", values, fieldErrors: {}, formError: "notFound" };
  }
  // Leaves the edit or "from feedback" address, so the form starts empty again.
  redirect(`/tracks/${trackId}?support=saved#support-heading`);
}

export async function deleteSupportEntryAction(entryId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(entryId).success) return;
  await deleteSupportEntry(membership.workspaceId, entryId);
  refresh();
}

export type ReportLinkFormState =
  | { status: "idle" }
  | { status: "created"; url: string }
  | { status: "error"; values: Record<string, string>; fieldErrors: Record<string, string> };

export async function createReportLinkAction(
  trackId: string,
  _previous: ReportLinkFormState,
  formData: FormData,
): Promise<ReportLinkFormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, REPORT_LINK_FIELDS);
  if (!idSchema.safeParse(trackId).success) {
    return { status: "error", values, fieldErrors: { form: "notFound" } };
  }
  const parsed = reportLinkInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const created = await createReportLink(membership.workspaceId, trackId, user.id, parsed.data);
  if (!created.ok) return { status: "error", values, fieldErrors: { form: "notFound" } };
  refresh();
  return { status: "created", url: created.url };
}

export async function revokeReportLinkAction(linkId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(linkId).success) return;
  await revokeReportLink(membership.workspaceId, linkId, user.id);
  refresh();
}
