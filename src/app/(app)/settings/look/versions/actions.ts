"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { pageVersionInputSchema } from "@/server/domain/page-versions";
import { deletePageVersion } from "@/server/repositories/page-versions";
import { savePageVersion, type SavePageVersionResult } from "@/server/services/page-versions";

export type SaveVersionAnswer = SavePageVersionResult | { ok: false; error: "invalid" };

const replacesSchema = z.strictObject({ id: z.uuid(), known: pageVersionInputSchema }).nullable();

/**
 * Adds a page version (`replaces` null) or saves one the editor loaded. The
 * plan, the limit, the roles and whether it changed since are checked on the
 * server: the page lets everybody try a version, whatever their plan.
 */
export async function savePageVersionAction(
  replaces: { id: string; known: unknown } | null,
  input: unknown,
): Promise<SaveVersionAnswer> {
  const { membership } = await requireMember();
  const old = replacesSchema.safeParse(replaces);
  const version = pageVersionInputSchema.safeParse(input);
  if (!old.success || !version.success) return { ok: false, error: "invalid" };
  const result = await savePageVersion(membership.workspaceId, old.data, version.data);
  // Also after a refusal about the other versions: they changed in another window.
  if (result.ok || result.error !== "plan_needed") refresh();
  return result;
}

/** Open to every plan: it only takes something away. */
export async function deletePageVersionAction(id: string): Promise<void> {
  const { membership } = await requireMember();
  const versionId = z.uuid().safeParse(id);
  if (versionId.success) await deletePageVersion(membership.workspaceId, versionId.data);
  refresh();
}
