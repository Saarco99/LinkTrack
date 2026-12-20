"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { lookInputSchema } from "@/server/domain/listening-look";
import {
  removeListeningLook,
  saveListeningLook,
  type SaveLookResult,
} from "@/server/services/listening-look";

export type SaveLookAnswer = SaveLookResult | { ok: false; error: "invalid" };

/**
 * Saves colours and logo in one step. The plan is checked here, on the server:
 * the page lets everybody try a look, whatever their plan.
 */
export async function saveLookAction(formData: FormData): Promise<SaveLookAnswer> {
  const { membership } = await requireMember();
  const parsed = lookInputSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: "invalid" };
  const result = await saveListeningLook(membership.workspaceId, parsed.data);
  if (result.ok) refresh();
  return result;
}

/** Back to the LinkTrack look: the colours and the logo are deleted. */
export async function removeLookAction(): Promise<void> {
  const { membership } = await requireMember();
  await removeListeningLook(membership.workspaceId);
  refresh();
}
