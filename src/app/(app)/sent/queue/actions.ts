"use server";

import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import {
  markAssistedSent,
  removeFromAssistedQueue,
  type AssistedSentResult,
} from "@/server/repositories/assisted-queue";
import { copyAssistedMessage, type AssistedCopyResult } from "@/server/services/assisted-queue";

// The id comes back from the browser; the repositories also scope every query
// to the member's workspace.
const idSchema = z.uuid();

/** "Copy message": the exact text with a fresh private link. */
export async function copyAssistedMessageAction(messageId: string): Promise<AssistedCopyResult> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return copyAssistedMessage(membership.workspaceId, messageId);
}

/** "Mark as sent": the artist sent it on SoundCloud, Trackstack, Instagram or WhatsApp. */
export async function markAssistedSentAction(messageId: string): Promise<AssistedSentResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return markAssistedSent(membership.workspaceId, messageId, user.id);
}

/** "Remove from list": it will not be sent, for example because the inbox is closed. */
export async function removeAssistedAction(messageId: string): Promise<AssistedSentResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return removeFromAssistedQueue(membership.workspaceId, messageId, user.id);
}
