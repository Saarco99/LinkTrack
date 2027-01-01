"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { lookInputSchema } from "@/server/domain/listening-look";
import { styleInputSchema } from "@/server/domain/listening-style";
import { pageWordsInputSchema } from "@/server/domain/page-words";
import { setPoolLine } from "@/server/repositories/pool-line";
import {
  removeListeningLook,
  saveListeningLook,
  type SaveLookResult,
} from "@/server/services/listening-look";

export type SaveLookAnswer = SaveLookResult | { ok: false; error: "invalid" };

/**
 * Saves colours, logo, font, background and words in one step.
 * The plan is checked here, on the server: the page lets everybody try a
 * look, whatever their plan.
 */
export async function saveLookAction(formData: FormData): Promise<SaveLookAnswer> {
  const { membership } = await requireMember();
  const fields = Object.fromEntries(formData);
  const look = lookInputSchema.safeParse(fields);
  const style = styleInputSchema.safeParse(fields);
  const words = pageWordsInputSchema.safeParse(fields.words ?? undefined);
  if (!look.success || !style.success || !words.success) return { ok: false, error: "invalid" };
  const result = await saveListeningLook(membership.workspaceId, {
    ...look.data,
    style: style.data,
    ...(words.data ? { words: words.data } : {}),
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

export type PoolLineState = { status: "idle" };

const poolLineSchema = z.enum(["on", "off"]);

/** The line to the track pool after an answer. On every plan, and for links that are out already. */
export async function savePoolLineAction(
  _previous: PoolLineState,
  formData: FormData,
): Promise<PoolLineState> {
  const { membership } = await requireMember();
  const parsed = poolLineSchema.safeParse(formData.get("poolLine"));
  if (parsed.success) {
    await setPoolLine(membership.workspaceId, parsed.data === "on");
    refresh();
  }
  return { status: "idle" };
}
