"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { adminReasonSchema } from "@/server/domain/pool-reports";
import { bringPageBack, keepPage, takePageDown } from "@/server/services/artist-page-reports";

const idSchema = z.uuid();

export async function takePageDownAction(
  workspaceId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["reason"]);
  const parsed = adminReasonSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { reason } = parsed.data;
  const done =
    idSchema.safeParse(workspaceId).success &&
    (await takePageDown({ workspaceId, adminUserId: user.id, reason }));
  // Another admin was first: the artist has that reason, and this one is not kept.
  if (!done) return { status: "error", values, fieldErrors: {}, formError: "tooLate" };
  refresh();
  return { status: "saved" };
}

/** The reports are answered and the page stays. */
export async function keepPageAction(workspaceId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(workspaceId).success) return;
  await keepPage({ workspaceId, adminUserId: user.id });
  refresh();
}

export async function bringPageBackAction(workspaceId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(workspaceId).success) return;
  await bringPageBack({ workspaceId, adminUserId: user.id });
  refresh();
}
