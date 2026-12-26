"use server";

import { z } from "zod";
import { logger } from "@/lib/logger";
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
const log = logger.child({ component: "assisted-queue" });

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

export interface SentAndNextResult {
  sent: AssistedSentResult;
  /** Null when the first message was not marked, or the next one could not be prepared. */
  next: AssistedCopyResult | null;
}

/**
 * "Sent. Open the next one": marks this message as sent and gives the text of
 * the next one. One request and not two, so that the browser still counts the
 * artist's press when the next chat opens. The next message is copied only
 * after this one is really marked.
 */
export async function markSentAndCopyNextAction(
  messageId: string,
  nextId: string,
): Promise<SentAndNextResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success || !idSchema.safeParse(nextId).success) {
    return { sent: { ok: false, error: "not_found" }, next: null };
  }
  const sent = await markAssistedSent(membership.workspaceId, messageId, user.id);
  if (!sent.ok) return { sent, next: null };
  try {
    return { sent, next: await copyAssistedMessage(membership.workspaceId, nextId) };
  } catch (error) {
    // The first one is marked: the artist has to hear that, whatever happened here.
    log.error("copying the next message failed", { messageId: nextId, error });
    return { sent, next: null };
  }
}

/** "Remove from list": it will not be sent, for example because the inbox is closed. */
export async function removeAssistedAction(messageId: string): Promise<AssistedSentResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return removeFromAssistedQueue(membership.workspaceId, messageId, user.id);
}
