"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { sentTilesSchema } from "@/server/domain/sent-tiles";
import { saveSentTilesChoice } from "@/server/repositories/member-preferences";

export type SentTilesState = { status: "idle" } | { status: "saved" } | { status: "error" };

/** Saves which squares this member sees on Sent, in order. Nobody else's view changes. */
export async function saveSentTilesAction(
  _previous: SentTilesState,
  formData: FormData,
): Promise<SentTilesState> {
  const { user, membership } = await requireMember();
  const parsed = sentTilesSchema.safeParse(formData.getAll("tiles"));
  if (!parsed.success) return { status: "error" };
  await saveSentTilesChoice(membership.workspaceId, user.id, parsed.data);
  refresh();
  return { status: "saved" };
}
