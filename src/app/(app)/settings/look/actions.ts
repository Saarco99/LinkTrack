"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { lookInputSchema } from "@/server/domain/listening-look";
import { styleInputSchema } from "@/server/domain/listening-style";
import { extrasInputSchema } from "@/server/domain/page-extras";
import {
  removeListeningLook,
  saveListeningLook,
  type SaveLookResult,
} from "@/server/services/listening-look";

export type SaveLookAnswer = SaveLookResult | { ok: false; error: "invalid" };

/**
 * Saves colours, logo, font, background, questions and links in one step.
 * The plan is checked here, on the server: the page lets everybody try a
 * look, whatever their plan.
 */
export async function saveLookAction(formData: FormData): Promise<SaveLookAnswer> {
  const { membership } = await requireMember();
  const fields = Object.fromEntries(formData);
  const look = lookInputSchema.safeParse(fields);
  const style = styleInputSchema.safeParse(fields);
  const extras = extrasInputSchema.safeParse(fields.extras ?? undefined);
  if (!look.success || !style.success || !extras.success) return { ok: false, error: "invalid" };
  const result = await saveListeningLook(membership.workspaceId, {
    ...look.data,
    style: style.data,
    extras: extras.data,
  });
  if (result.ok) refresh();
  return result;
}

/** Back to the LinkTrack look: colours, logo, font and background are deleted. */
export async function removeLookAction(): Promise<void> {
  const { membership } = await requireMember();
  await removeListeningLook(membership.workspaceId);
  refresh();
}
