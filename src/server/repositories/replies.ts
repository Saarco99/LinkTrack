import "server-only";
import { and, eq, exists, gt, inArray, isNotNull, min, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaignRecipient, channelAccount, message, reply } from "@/server/db/schema";
import { REPLY_LOOKBACK_DAYS, type ReplyCursor } from "@/server/domain/replies";
import { discardFollowUpDrafts } from "./follow-ups";
import type { Executor } from "./messages";

export interface ReplyAccount {
  workspaceId: string;
  accountId: string;
}

const lookbackStart = (now: Date) =>
  new Date(now.getTime() - REPLY_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

/**
 * Accounts that read replies (IMAP set up, not paused) and sent a promo
 * recently enough to expect one: the worker's sweep, across workspaces.
 */
export async function listReplyAccounts(now: Date = new Date()): Promise<ReplyAccount[]> {
  return db()
    .select({ workspaceId: channelAccount.workspaceId, accountId: channelAccount.id })
    .from(channelAccount)
    .where(
      and(
        isNotNull(channelAccount.imapHost),
        eq(channelAccount.status, "active"),
        exists(
          db()
            .select({ one: sql`1` })
            .from(message)
            .where(
              and(
                eq(message.workspaceId, channelAccount.workspaceId),
                eq(message.channelAccountId, channelAccount.id),
                gt(message.sentAt, lookbackStart(now)),
              ),
            ),
        ),
      ),
    );
}

export interface ReplySyncState extends ReplyCursor {
  mailbox: string | null;
  /** The oldest promo still inside the lookback; null when none was sent. */
  oldestSentAt: Date | null;
}

export async function getReplySyncState(
  workspaceId: string,
  accountId: string,
  now: Date = new Date(),
): Promise<ReplySyncState | null> {
  const [account] = await db()
    .select({
      uidValidity: channelAccount.imapUidValidity,
      lastUid: channelAccount.imapLastUid,
      mailbox: channelAccount.imapMailbox,
    })
    .from(channelAccount)
    .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)));
  if (!account) return null;
  const [oldest] = await db()
    .select({ at: min(message.sentAt) })
    .from(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.channelAccountId, accountId),
        gt(message.sentAt, lookbackStart(now)),
      ),
    );
  return { ...account, oldestSentAt: oldest?.at ?? null };
}

/**
 * Which of these Message-IDs belong to promos this account delivered, keyed
 * by Message-ID. Mail that answers nothing of ours is never stored.
 */
export async function matchSentMessages(
  workspaceId: string,
  accountId: string,
  smtpMessageIds: readonly string[],
): Promise<Map<string, string>> {
  if (smtpMessageIds.length === 0) return new Map();
  const rows = await db()
    .select({ id: message.id, smtpMessageId: message.smtpMessageId })
    .from(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.channelAccountId, accountId),
        eq(message.state, "sent"),
        inArray(message.smtpMessageId, [...new Set(smtpMessageIds)]),
      ),
    );
  return new Map(rows.flatMap((row) => (row.smtpMessageId ? [[row.smtpMessageId, row.id]] : [])));
}

/** Stores one detected reply; a reply already stored (same Message-ID) is skipped. */
export async function saveDetectedReply(
  workspaceId: string,
  input: {
    messageId: string;
    receivedAt: Date;
    snippet: string | null;
    replyMessageId: string;
    imapUid: number;
  },
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const inserted = await tx
      .insert(reply)
      .values({ workspaceId, source: "imap", ...input })
      .onConflictDoNothing({ target: [reply.workspaceId, reply.replyMessageId] })
      .returning({ id: reply.id });
    if (inserted.length === 0) return false;
    await discardFollowUpDraftsForMessage(tx, workspaceId, input.messageId);
    return true;
  });
}

/** They replied: a follow-up drafted for them is no longer wanted. */
async function discardFollowUpDraftsForMessage(
  tx: Executor,
  workspaceId: string,
  messageId: string,
): Promise<void> {
  const [answered] = await tx
    .select({ campaignRecipientId: message.campaignRecipientId })
    .from(message)
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)));
  if (answered) await discardFollowUpDrafts(tx, workspaceId, answered.campaignRecipientId);
}

export async function saveReplyCursor(
  workspaceId: string,
  accountId: string,
  cursor: { uidValidity: number; lastUid: number | null },
  now: Date = new Date(),
): Promise<void> {
  await db()
    .update(channelAccount)
    .set({
      imapUidValidity: cursor.uidValidity,
      imapLastUid: cursor.lastUid,
      imapLastSyncedAt: now,
    })
    .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)));
}

/**
 * The artist logs a reply that LinkTrack could not see (another inbox, a
 * DM about the email). Only a delivered message can be answered, and it is
 * logged once.
 */
export async function recordManualReply(
  workspaceId: string,
  messageId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [target] = await tx
      .select({ state: message.state })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)))
      .for("update", { of: message });
    if (target?.state !== "sent") return false;
    const [existing] = await tx
      .select({ id: reply.id })
      .from(reply)
      .where(and(eq(reply.workspaceId, workspaceId), eq(reply.messageId, messageId)))
      .limit(1);
    if (existing) return false;
    await tx
      .insert(reply)
      .values({ workspaceId, messageId, source: "manual", receivedAt: now, snippet: null });
    await discardFollowUpDraftsForMessage(tx, workspaceId, messageId);
    return true;
  });
}
