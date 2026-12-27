"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { pageVersionInputSchema } from "@/server/domain/page-versions";
import { deletePageVersion } from "@/server/repositories/page-versions";
import { savePageVersion, type SavePageVersionResult } from "@/server/services/page-versions";

export type SaveVersionAnswer = SavePageVersionResult | { ok: false; error: "invalid" };

/**
 * Adds a page version (`id` null) or saves one. The plan, the limit and the
 * roles are checked on the server: the page lets everybody try a version,
 * whatever their plan.
 */
export async function savePageVersionAction(
  id: string | null,
  input: unknown,
): Promise<SaveVersionAnswer> {
  const { membership } = await requireMember();
  const versionId = z.uuid().nullable().safeParse(id);
  const version = pageVersionInputSchema.safeParse(input);
  if (!versionId.success || !version.success) return { ok: false, error: "invalid" };
  const result = await savePageVersion(membership.workspaceId, versionId.data, version.data);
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
