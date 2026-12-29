import "server-only";
import { logger } from "@/lib/logger";
import { openReplyMailbox, type OpenMailboxResult } from "@/server/channels/email-imap";
import type { ConnectionFailureCode } from "@/server/channels/mail-failures";
import { DecryptionError } from "@/server/crypto/encryption";
import type { MailServerSettings } from "@/server/domain/email-account";
import { mayBeBounce, parseBounce, type BounceReport } from "@/server/domain/bounces";
import {
  messageIdsIn,
  planReplySync,
  REPLY_LOOKBACK_DAYS,
  replySnippet,
} from "@/server/domain/replies";
import { findOnlySentTo, saveDetectedBounce } from "@/server/repositories/bounces";
import { getEmailAccountCredentials } from "@/server/repositories/channel-accounts";
import {
  getReplySyncState,
  matchSentMessages,
  saveDetectedReply,
  saveReplyCursor,
} from "@/server/repositories/replies";

const log = logger.child({ component: "replies" });

export type ReplySyncResult =
  | { kind: "synced"; read: number; found: number; bounced: number }
  | { kind: "skipped"; reason: "no_account" | "no_imap" | "credentials_unreadable" }
  | { kind: "failed"; code: ConnectionFailureCode };

export interface ReplySyncDeps {
  now: () => Date;
  openMailbox: (server: MailServerSettings, mailbox: string) => Promise<OpenMailboxResult>;
}

const defaultDeps: ReplySyncDeps = {
  now: () => new Date(),
  openMailbox: (server, mailbox) => openReplyMailbox(server, mailbox),
};

/**
 * Reads the account's new emails and records the ones that answer a promo
 * it sent, and the bounce reports for promos that could not be delivered.
 * A bounce report is never a reply, even when it names the promo the way a
 * reply does, and neither is an out-of-office answer: nobody wrote it. Only
 * headers are read for the rest, and nothing is stored about them. The
 * mailbox is opened read-only, so nothing is marked as read.
 */
export async function syncReplies(
  workspaceId: string,
  accountId: string,
  deps: ReplySyncDeps = defaultDeps,
): Promise<ReplySyncResult> {
  let account;
  try {
    account = await getEmailAccountCredentials(workspaceId, accountId);
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    return { kind: "skipped", reason: "credentials_unreadable" };
  }
  if (!account) return { kind: "skipped", reason: "no_account" };
  if (!account.imap) return { kind: "skipped", reason: "no_imap" };

  const now = deps.now();
  const state = await getReplySyncState(workspaceId, accountId, now);
  if (!state) return { kind: "skipped", reason: "no_account" };

  const opened = await deps.openMailbox(account.imap, state.mailbox ?? "INBOX");
  if (!opened.ok) {
    log.warn("reply sync could not open the mailbox", { code: opened.failure });
    return { kind: "failed", code: opened.failure };
  }
  const { mailbox } = opened;
  try {
    const plan = planReplySync({
      cursor: state,
      uidValidity: mailbox.uidValidity,
      oldestSentAt: state.oldestSentAt,
      now,
    });
    const headers = await mailbox.headers(plan);
    const matches = await matchSentMessages(
      workspaceId,
      accountId,
      headers.flatMap((mail) => messageIdsIn(mail.inReplyTo, mail.references)),
    );

    let found = 0;
    let bounced = 0;
    for (const mail of headers) {
      if (mayBeBounce(mail)) {
        const source = await mailbox.source(mail.uid);
        const report = parseBounce(source ?? "");
        if (report.kind === "hard_bounce") {
          const target = await bouncedMessageOf(workspaceId, accountId, report, {
            receivedAt: mail.date ?? now,
            now,
          });
          if (
            target &&
            (await saveDetectedBounce(workspaceId, {
              messageId: target,
              bounce: report.bounce,
              bouncedAt: mail.date ?? now,
            }))
          ) {
            bounced += 1;
          }
        }
        // Delay warnings and other reports are neither bounces nor replies.
        if (report.kind !== "not_bounce") continue;
      }
      // After the bounces: a delivery report is an automatic answer too.
      if (mail.automatic || !mail.messageId) continue;
      // In-Reply-To names the email answered; References may name older ones too.
      const answered = messageIdsIn(mail.inReplyTo, mail.references)
        .map((id) => matches.get(id))
        .find((id) => id !== undefined);
      if (!answered) continue;
      const text = await mailbox.text(mail.uid);
      const saved = await saveDetectedReply(workspaceId, {
        messageId: answered,
        receivedAt: mail.date ?? now,
        snippet: text === null ? null : replySnippet(text),
        replyMessageId: mail.messageId,
        imapUid: mail.uid,
      });
      if (saved) found += 1;
    }

    // After the last email read; with nothing found by date, after
    // everything already in the mailbox.
    const lastUid = headers.at(-1)?.uid ?? (plan.kind === "after" ? plan.uid : mailbox.uidNext - 1);
    await saveReplyCursor(
      workspaceId,
      accountId,
      { uidValidity: mailbox.uidValidity, lastUid },
      now,
    );
    // Counts only: never addresses, subjects or text.
    log.info("replies synced", { read: headers.length, found, bounced });
    return { kind: "synced", read: headers.length, found, bounced };
  } finally {
    await mailbox.close();
  }
}

/**
 * The promo a hard bounce is about: by the Message-ID the report returns,
 * as replies are matched, or else by the failed address, but only when this
 * account sent exactly one promo there in the lookback window. The window
 * ends now, not at the report's Date header: that has whole seconds and the
 * remote server's clock, so it can read earlier than the send it reports on.
 */
async function bouncedMessageOf(
  workspaceId: string,
  accountId: string,
  report: Extract<BounceReport, { kind: "hard_bounce" }>,
  { receivedAt, now }: { receivedAt: Date; now: Date },
): Promise<string | null> {
  const matches = await matchSentMessages(workspaceId, accountId, report.originalMessageIds);
  const byId = report.originalMessageIds.map((id) => matches.get(id)).find(Boolean);
  if (byId) return byId;
  if (report.originalMessageIds.length > 0 || !report.finalRecipient) return null;
  const from = new Date(receivedAt.getTime() - REPLY_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  return findOnlySentTo(workspaceId, accountId, report.finalRecipient, { from, to: now });
}
