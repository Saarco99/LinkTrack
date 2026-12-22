"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import {
  messageTemplateNameSchema,
  messageTemplateSchema,
} from "@/server/domain/message-templates";
import {
  createMessageTemplate,
  deleteMessageTemplate,
  renameMessageTemplate,
  setDefaultMessageTemplate,
} from "@/server/repositories/message-templates";
import type { RenameTemplateState, SaveAsTemplateState } from "./state";

const idSchema = z.uuid();

/**
 * Saves the composer's current subject and message under a name. It is
 * called with the editor's text, not a form, because the dialog sits inside
 * the composer's own form.
 */
export async function saveAsTemplateAction(input: unknown): Promise<SaveAsTemplateState> {
  const { membership } = await requireMember();
  const parsed = messageTemplateSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    const textProblem = "subject" in fieldErrors || "body" in fieldErrors;
    return { status: "error", fieldErrors, reason: textProblem ? "invalid" : undefined };
  }
  const saved = await createMessageTemplate(membership.workspaceId, parsed.data);
  if (!saved.ok) return { status: "error", fieldErrors: {}, reason: saved.error };
  refresh();
  return { status: "saved", name: parsed.data.name };
}

export async function renameTemplateAction(
  templateId: string,
  _previous: RenameTemplateState,
  formData: FormData,
): Promise<RenameTemplateState> {
  const { membership } = await requireMember();
  const raw = formData.get("name");
  const value = typeof raw === "string" ? raw : "";
  if (!idSchema.safeParse(templateId).success) {
    return { status: "error", value, reason: "not_found" };
  }
  const name = messageTemplateNameSchema.safeParse(value);
  if (!name.success) {
    return { status: "error", value, fieldError: name.error.issues[0]?.message };
  }
  const renamed = await renameMessageTemplate(membership.workspaceId, templateId, name.data);
  if (!renamed) return { status: "error", value, reason: "not_found" };
  refresh();
  return { status: "saved" };
}

/**
 * Makes a template the one new campaigns start with, or clears that with
 * null. False when the template no longer exists.
 */
export async function setDefaultTemplateAction(templateId: unknown): Promise<boolean> {
  const { membership } = await requireMember();
  const parsed = idSchema.nullable().safeParse(templateId);
  if (!parsed.success) return false;
  const done = await setDefaultMessageTemplate(membership.workspaceId, parsed.data);
  if (done) refresh();
  return done;
}

export async function deleteTemplateAction(templateId: string): Promise<void> {
  const { membership } = await requireMember();
  if (idSchema.safeParse(templateId).success) {
    await deleteMessageTemplate(membership.workspaceId, templateId);
  }
  redirect("/campaigns/templates?deleted=1");
}
