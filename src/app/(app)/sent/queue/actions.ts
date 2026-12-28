"use server";

import { z } from "zod";
import { ASSISTED_CHANNELS } from "@/server/domain/assisted-queue";
import { logger } from "@/lib/logger";
import { requireMember } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import {
  checkAssisted,
  clearNotContactable,
  markAssistedSent,
  removeFromAssistedQueue,
  takeBackToEdit,
  type AssistedCheckResult,
  type AssistedEditResult,
  type AssistedSentResult,
} from "@/server/repositories/assisted-queue";
import { copyAssistedMessage, type AssistedCopyResult } from "@/server/services/assisted-queue";
import { MAX_NEXT, type QueueItemError } from "./queue-state";

// The id comes back from the browser; the repositories also scope every query
// to the member's workspace.
const idSchema = z.uuid();
const nextIdsSchema = z.array(idSchema).max(MAX_NEXT);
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

/** Coming back from a chat: whether the question about it still makes sense. */
export async function checkAssistedAction(messageId: string): Promise<AssistedCheckResult> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found", name: "" };
  return checkAssisted(membership.workspaceId, messageId);
}

export interface SentAndNextResult {
  sent: AssistedSentResult;
  /** People who turned out not to be able to get theirs, with the reason. */
  passed: { messageId: string; error: QueueItemError }[];
  /** Null when the first message was not marked, or nobody after it could be prepared. */
  next: { messageId: string; text: string } | null;
}

/**
 * "Sent, open the next one": marks this message as sent and gives the text of
 * the first of `nextIds` that can still go out. One request and not several, so
 * that the browser still counts the artist's press when the next chat opens.
 * Nothing is copied unless this message is really marked.
 */
export async function markSentAndCopyNextAction(
  messageId: string,
  nextIds: string[],
): Promise<SentAndNextResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success || !nextIdsSchema.safeParse(nextIds).success) {
    return { sent: { ok: false, error: "not_found" }, passed: [], next: null };
  }
  const sent = await markAssistedSent(membership.workspaceId, messageId, user.id);
  const passed: SentAndNextResult["passed"] = [];
  if (!sent.ok) return { sent, passed, next: null };
  for (const nextId of nextIds) {
    try {
      const copy = await copyAssistedMessage(membership.workspaceId, nextId);
      if (copy.ok) return { sent, passed, next: { messageId: nextId, text: copy.text } };
      passed.push({ messageId: nextId, error: copy.error });
    } catch (error) {
      // The first one is marked: the artist has to hear that, whatever happened here.
      log.error("copying the next message failed", { messageId: nextId, error });
      passed.push({ messageId: nextId, error: "unexpected" });
      break;
    }
  }
  return { sent, passed, next: null };
}

/** "Clear": the messages to people who may not get one any more leave the list for good. */
export async function clearTakenOffAction(
  campaignId: string | null,
  channel: string | null,
): Promise<void> {
  const { membership } = await requireMember();
  if (campaignId !== null && !idSchema.safeParse(campaignId).success) return;
  // Only what the line beside the button names: the campaign and channel shown.
  const shown = z.enum(ASSISTED_CHANNELS).nullable().safeParse(channel);
  if (!shown.success) return;
  await clearNotContactable(membership.workspaceId, {
    campaignId: campaignId ?? undefined,
    channel: shown.data ?? undefined,
  });
  revalidatePath("/sent/queue");
}

/** "Remove from list": it will not be sent, for example because the inbox is closed. */
export async function removeAssistedAction(messageId: string): Promise<AssistedSentResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return removeFromAssistedQueue(membership.workspaceId, messageId, user.id);
}

/** "Edit": back to a draft on the campaign's review step, where it needs a new approval. */
export async function editAssistedAction(messageId: string): Promise<AssistedEditResult> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { ok: false, error: "not_found" };
  return takeBackToEdit(membership.workspaceId, messageId, user.id);
}
