import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { AutomaticChannelAdapter, SendOutcome } from "@/server/channels/types";
import { DecryptionError } from "@/server/crypto/encryption";
import { emailHtml, emailLines, type EmailButton } from "@/server/domain/email-buttons";
import { listenPageUrl, renderForDelivery } from "@/server/domain/merge-fields";
import { resolveAttempt } from "@/server/domain/sending";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { catalogForMessage } from "./catalog";
import { emailAdapterFor } from "./email-adapters";
import { hasBenefit } from "./plans";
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
  /** Tests turn plans on; the instance's setting otherwise. */
  plansOn?: boolean;
}

const defaultDeps = (): SendingDeps => ({
  now: () => new Date(),
  random: Math.random,
  appUrl: env().APP_URL,
  adapterFor: (account) => emailAdapterFor(account),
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

  const outcome = await deliver(deps, account, workspaceId, claim.email);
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

/** The optional HTML part (Pro): the same words, with the LinkTrack links as buttons. */
async function htmlFor(
  deps: SendingDeps,
  workspaceId: string,
  email: ClaimedEmail,
  body: string,
  buttons: readonly EmailButton[],
): Promise<string | undefined> {
  if (!email.emailButtons) return undefined;
  if (!(await hasBenefit(workspaceId, "emailButtons", deps.now(), deps.plansOn))) return undefined;
  return emailHtml(emailLines(body, buttons));
}

const buttonWords = createTranslator({
  locale: defaultLocale,
  messages,
  namespace: "emailButtons",
});

/**
 * The email is already claimed: a lookup that throws here would leave it
 * "delivery unknown". Without the catalog line it still goes out.
 */
async function catalogOrNone(deps: SendingDeps, workspaceId: string, email: ClaimedEmail) {
  try {
    return await catalogForMessage(workspaceId, email.contactId, email, {
      now: deps.now(),
      plansOn: deps.plansOn,
      appUrl: deps.appUrl,
    });
  } catch (error) {
    // The error's name only: a database error can quote the person's details.
    log.warn("catalog lookup failed; sending without the catalog line", {
      messageId: email.messageId,
      error: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}

async function deliver(
  deps: SendingDeps,
  account: EmailAccountCredentials,
  workspaceId: string,
  email: ClaimedEmail,
): Promise<SendOutcome> {
  const listenUrl = listenPageUrl(deps.appUrl, email.token);
  const catalog = await catalogOrNone(deps, workspaceId, email);
  const rendered = renderForDelivery(email.body, listenUrl, catalog, email.kind);
  const headers = listUnsubscribeHeaders(deps.appUrl, email.token, account.listUnsubscribeHeader);
  if (!rendered.ok || !headers.ok) return { kind: "rejected", code: "invalid_message" };
  const body = appendOptOutFooter(rendered.body, {
    line: email.optOutLine,
    url: optOutPageUrl(deps.appUrl, email.token),
    mailingAddress: email.mailingAddress,
  });
  const buttons: EmailButton[] = [{ url: listenUrl, label: buttonWords("listen") }];
  if (catalog) buttons.push({ url: catalog.url, label: buttonWords("catalog") });
  const html = await htmlFor(deps, workspaceId, email, body, buttons);
  return deps.adapterFor(account).send({
    messageId: email.messageId,
    to: { address: email.to.address, ...(email.to.name ? { name: email.to.name } : {}) },
    subject: email.subject,
    body,
    ...(html ? { html } : {}),
    headers: headers.headers,
  });
}
