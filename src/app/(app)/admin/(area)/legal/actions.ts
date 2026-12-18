"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { LEGAL_BODY_MAX, LEGAL_PAGE_SLUGS, hasUnfinishedParts } from "@/server/domain/legal-pages";
import { publishLegalPage, saveLegalPage } from "@/server/repositories/legal-pages";

export type LegalFormState = FormState | { status: "published" };

const slugSchema = z.enum(LEGAL_PAGE_SLUGS);
// Browsers send a text area with Windows line ends.
const bodySchema = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().min(1, { error: "empty" }).max(LEGAL_BODY_MAX, { error: "too_long" }));

/** One form, two buttons: what is published is always the text on the screen. */
export async function saveLegalPageAction(
  slug: string,
  _previous: LegalFormState,
  formData: FormData,
): Promise<LegalFormState> {
  const { user } = await requireAdmin();
  const raw = formData.get("body");
  const values = { body: typeof raw === "string" ? raw : "" };
  const page = slugSchema.safeParse(slug);
  if (!page.success) return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  const body = bodySchema.safeParse(values.body);
  if (!body.success) {
    const code = body.error.issues[0]?.message ?? "empty";
    return { status: "error", values, fieldErrors: { body: code } };
  }
  const edit = { slug: page.data, body: body.data, actorUserId: user.id };

  if (formData.get("intent") !== "publish") {
    await saveLegalPage(edit);
    refresh();
    return { status: "saved" };
  }
  if (hasUnfinishedParts(body.data)) {
    return { status: "error", values, fieldErrors: { body: "unfinished" } };
  }
  await publishLegalPage(edit);
  refresh();
  return { status: "published" };
}
