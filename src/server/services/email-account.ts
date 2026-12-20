import "server-only";
import { randomUUID } from "node:crypto";
import { logger } from "@/lib/logger";
import { checkImapConnection } from "@/server/channels/email-imap";
import { checkGmailAccess } from "@/server/channels/email-gmail";
import { checkSmtpConnection } from "@/server/channels/email-smtp";
import type { ConnectionCheck } from "@/server/channels/mail-failures";
import type { OutgoingMessage, SendOutcome } from "@/server/channels/types";
import { DecryptionError } from "@/server/crypto/encryption";
import {
  getEmailAccount,
  getEmailAccountCredentials,
  lastTestEmailAt,
  markEmailAccountVerified,
  recordTestEmail,
  type EmailAccountCredentials,
} from "@/server/repositories/channel-accounts";
import { getWorkspaceOptOut } from "@/server/repositories/deliverability-settings";
import { emailAdapterFor, gmailClient } from "./email-adapters";

const log = logger.child({ component: "email-account" });

/** Why a check could not even start. */
export type AccountProblem = "no_account" | "credentials_unreadable";

export type ConnectionTestResult =
  | { ok: true; smtp: ConnectionCheck; imap: ConnectionCheck | null }
  | { ok: false; error: AccountProblem };

export type TestEmailResult =
  | { ok: true }
  | { ok: false; error: AccountProblem | "too_soon" }
  | { ok: false; error: "not_sent"; outcome: Exclude<SendOutcome, { kind: "sent" }> };

/** One test email per account in this window, so the button cannot become a mailer. */
export const TEST_EMAIL_INTERVAL_MS = 30_000;

async function loadAccount(
  workspaceId: string,
): Promise<{ ok: true; account: EmailAccountCredentials } | { ok: false; error: AccountProblem }> {
  const view = await getEmailAccount(workspaceId);
  if (!view) return { ok: false, error: "no_account" };
  try {
    const account = await getEmailAccountCredentials(workspaceId, view.id);
    return account ? { ok: true, account } : { ok: false, error: "no_account" };
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    log.warn("stored mail credentials cannot be decrypted", { reason: error.reason });
    return { ok: false, error: "credentials_unreadable" };
  }
}

async function checkSending(account: EmailAccountCredentials): Promise<ConnectionCheck> {
  if (account.method === "smtp") return checkSmtpConnection(account.smtp);
  const client = gmailClient();
  if (client === null) return "auth_failed";
  return checkGmailAccess(
    {
      id: account.id,
      fromName: account.fromName,
      fromEmail: account.fromEmail,
      refreshToken: account.gmail.refreshToken,
    },
    { client },
  );
}

/**
 * Logs in to the saved SMTP server (or, for a connected Gmail, asks Google
 * for a fresh access token), and the IMAP server when one is set, without
 * sending anything. Both passing marks the account as verified.
 */
export async function testEmailAccountConnection(
  workspaceId: string,
): Promise<ConnectionTestResult> {
  const loaded = await loadAccount(workspaceId);
  if (!loaded.ok) return loaded;
  const { account } = loaded;
  const [smtp, imap] = await Promise.all([
    checkSending(account),
    account.imap ? checkImapConnection(account.imap) : Promise.resolve(null),
  ]);
  log.info("mail connection tested", { smtp, imap });
  if (smtp === "ok" && (imap === null || imap === "ok")) {
    await markEmailAccountVerified(workspaceId, account.id);
  }
  return { ok: true, smtp, imap };
}

/**
 * Sends one email through the saved account to the signed-in member's own
 * address, with previews of the campaign opt-out settings.
 */
export async function sendTestEmail(
  workspaceId: string,
  member: { userId: string; email: string; name: string },
  compose: (account: {
    fromName: string;
    fromEmail: string;
    /** The SMTP server; null for a connected Gmail. */
    host: string | null;
    listUnsubscribeHeader: boolean;
    /** Null when the artist turned the opt-out line off. */
    optOutLine: string | null;
  }) => {
    subject: string;
    body: string;
    headers?: OutgoingMessage["headers"];
  },
  now: Date = new Date(),
): Promise<TestEmailResult> {
  const loaded = await loadAccount(workspaceId);
  if (!loaded.ok) return loaded;
  const { account } = loaded;

  const last = await lastTestEmailAt(workspaceId, account.id);
  if (last && now.getTime() - last.getTime() < TEST_EMAIL_INTERVAL_MS) {
    return { ok: false, error: "too_soon" };
  }
  const optOut = await getWorkspaceOptOut(workspaceId);
  if (optOut === null) throw new Error("workspace opt-out wording is missing");
  const optOutLine = optOut.line;

  const outcome = await emailAdapterFor(account).send({
    messageId: randomUUID(),
    to: { address: member.email, name: member.name },
    ...compose({
      fromName: account.fromName,
      fromEmail: account.fromEmail,
      host: account.method === "smtp" ? account.smtp.host : null,
      listUnsubscribeHeader: account.listUnsubscribeHeader,
      optOutLine,
    }),
  });
  if (outcome.kind !== "sent") {
    // Codes only: the outcome never holds addresses or server text.
    log.warn("test email not sent", { ...outcome });
    return { ok: false, error: "not_sent", outcome };
  }
  await recordTestEmail(workspaceId, member.userId, account.id);
  // For a connected Gmail the test email is the check: it proves the grant.
  if (account.method === "gmail") await markEmailAccountVerified(workspaceId, account.id);
  log.info("test email sent");
  return { ok: true };
}
