import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import messages from "@/i18n/messages/en.json";
import { EmailSmtpAdapter } from "@/server/channels/email-smtp";
import type { AutomaticChannelAdapter, SendOutcome } from "@/server/channels/types";
import { DecryptionError } from "@/server/crypto/encryption";
import { listenPageUrl, renderForDelivery } from "@/server/domain/merge-fields";
import { resolveAttempt } from "@/server/domain/sending";
import {
  appendOptOutFooter,
  listUnsubscribeHeaders,
  optOutPageUrl,
} from "@/server/domain/unsubscribe";
import {
  getEmailAccountCredentials,
  type EmailAccountCredentials,
} from "@/server/repositories/channel-accounts";
import {
  claimNextEmail,
  pauseAccount,
  recordAttempt,
  type ClaimedEmail,
} from "@/server/repositories/sending";

const log = logger.child({ component: "sending" });

export type DispatchResult =
  | { kind: "idle" | "busy" | "paused" }
  /** The account may send again at `at`. */
  | { kind: "wait"; at: Date }
  /** One message was handled; look for the next one at once. */
  | { kind: "continue" }
  /** One message went out (or failed for good); the next may go at `at`. */
  | { kind: "sent" | "failed" | "retry"; at: Date };

export interface SendingDeps {
  now: () => Date;
  random: () => number;
  appUrl: string;
  adapterFor: (account: EmailAccountCredentials) => AutomaticChannelAdapter;
}

const defaultDeps = (): SendingDeps => ({
  now: () => new Date(),
  random: Math.random,
  appUrl: env().APP_URL,
  adapterFor: (account) => new EmailSmtpAdapter(account),
});

/**
 * Sends the account's next approved email, if pace, daily cap and opt-outs
 * allow it. Exactly one attempt per call: the job calls again when the
 * result says when.
 */
export async function sendNextEmail(
  workspaceId: string,
  accountId: string,
  deps: SendingDeps = defaultDeps(),
): Promise<DispatchResult> {
  let account: EmailAccountCredentials | null;
  try {
    account = await getEmailAccountCredentials(workspaceId, accountId);
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    log.warn("sending paused: credentials cannot be decrypted", { reason: error.reason });
    await pauseAccount(workspaceId, accountId, "credentials_unreadable");
    return { kind: "paused" };
  }
  if (!account) return { kind: "idle" };

  const claim = await claimNextEmail(workspaceId, accountId, {
    now: deps.now(),
    random: deps.random,
  });
  switch (claim.kind) {
    case "idle":
    case "busy":
    case "paused":
      return { kind: claim.kind };
    case "wait":
      return { kind: "wait", at: claim.until };
    case "skipped":
      return { kind: "continue" };
    case "claimed":
      break;
  }

  const outcome = await deliver(deps, account, claim.email);
  const now = deps.now();
  const resolution = resolveAttempt(outcome, claim.email.attempts, now);
  await recordAttempt(workspaceId, accountId, claim.email.messageId, resolution, now);
  // Codes only: never the address, the text or the token.
  log.info("email attempt", {
    messageId: claim.email.messageId,
    attempt: claim.email.attempts,
    result: resolution.event,
    code: "code" in resolution ? resolution.code : undefined,
  });
  switch (resolution.event) {
    case "deliver":
      return { kind: "sent", at: now };
    case "requeue":
      return resolution.pauseAccount
        ? { kind: "paused" }
        : { kind: "retry", at: resolution.retryAt };
    case "fail":
      return resolution.pauseAccount ? { kind: "paused" } : { kind: "failed", at: now };
  }
}

async function deliver(
  deps: SendingDeps,
  account: EmailAccountCredentials,
  email: ClaimedEmail,
): Promise<SendOutcome> {
  const rendered = renderForDelivery(email.body, listenPageUrl(deps.appUrl, email.token));
  const headers = listUnsubscribeHeaders(deps.appUrl, email.token);
  if (!rendered.ok || !headers.ok) return { kind: "rejected", code: "invalid_message" };
  const body = appendOptOutFooter(rendered.body, {
    // The worker has no request locale; instances run one language for now.
    notice: messages.optOut.emailFooter,
    url: optOutPageUrl(deps.appUrl, email.token),
    mailingAddress: email.mailingAddress,
  });
  return deps.adapterFor(account).send({
    messageId: email.messageId,
    to: { address: email.to.address, ...(email.to.name ? { name: email.to.name } : {}) },
    subject: email.subject,
    body,
    headers: headers.headers,
  });
}
