import "server-only";
import { logger } from "@/lib/logger";
import { openReplyMailbox, type OpenMailboxResult } from "@/server/channels/email-imap";
import type { ConnectionFailureCode } from "@/server/channels/mail-failures";
import { DecryptionError } from "@/server/crypto/encryption";
import type { MailServerSettings } from "@/server/domain/email-account";
import { messageIdsIn, planReplySync, replySnippet } from "@/server/domain/replies";
import { getEmailAccountCredentials } from "@/server/repositories/channel-accounts";
import {
  getReplySyncState,
  matchSentMessages,
  saveDetectedReply,
  saveReplyCursor,
} from "@/server/repositories/replies";

const log = logger.child({ component: "replies" });

export type ReplySyncResult =
  | { kind: "synced"; read: number; found: number }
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
 * it sent. Only headers are read for the rest, and nothing is stored about
 * them. The mailbox is opened read-only, so nothing is marked as read.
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
    for (const mail of headers) {
      if (!mail.messageId) continue;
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
    log.info("replies synced", { read: headers.length, found });
    return { kind: "synced", read: headers.length, found };
  } finally {
    await mailbox.close();
  }
}
