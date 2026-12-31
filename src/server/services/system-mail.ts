import { randomUUID } from "node:crypto";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { env, type Env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { EmailSmtpAdapter, type SmtpAccount } from "@/server/channels/email-smtp";
import type { ListUnsubscribeHeaders } from "@/server/domain/unsubscribe";
import { takeAccountEmailAllowance } from "@/server/repositories/account-email-limit";
import type {
  AutomaticChannelAdapter,
  DeliveryFailureCode,
  SendOutcome,
} from "@/server/channels/types";

const log = logger.child({ component: "system-mail" });

/**
 * The instance's own mailbox, used for account emails, artist digests and
 * server alerts to the site admins.
 * Artists' promos never go through it: they leave from each artist's own
 * account. Null when the instance has none.
 */
export function systemMailAccount(config: Env): SmtpAccount | null {
  if (!config.SYSTEM_SMTP_HOST || !config.SYSTEM_MAIL_FROM) return null;
  return {
    fromName: config.SYSTEM_MAIL_FROM_NAME,
    fromEmail: config.SYSTEM_MAIL_FROM,
    smtp: {
      host: config.SYSTEM_SMTP_HOST,
      port: config.SYSTEM_SMTP_PORT,
      security: config.SYSTEM_SMTP_SECURITY,
      // A relay that needs no login (on the same machine) offers no AUTH,
      // and the adapter then never logs in.
      username: config.SYSTEM_SMTP_USERNAME ?? "",
      password: config.SYSTEM_SMTP_PASSWORD ?? "",
    },
  };
}

export function systemMailEnabled(): boolean {
  return systemMailAccount(env()) !== null;
}

export type AccountEmail =
  | { kind: "verify"; name: string; url: string }
  | { kind: "reset"; name: string; url: string }
  | { kind: "existingAccount"; name: string; signInUrl: string; resetUrl: string };

export interface DailyDigestEmail {
  name: string;
  date: string;
  opens: number;
  /** Left out of the email when zero, so a digest without it reads as before. */
  soundcloud: number;
  plays: number;
  feedback: number;
  replies: number;
}

export type SystemEmailKind =
  AccountEmail["kind"] | "dailyDigest" | "ticketAnswered" | "serverAlert" | "pool" | "poolInbox";

const LOG_SUBJECT: Record<SystemEmailKind, string> = {
  verify: "account email",
  reset: "account email",
  existingAccount: "account email",
  dailyDigest: "daily digest email",
  ticketAnswered: "ticket answer email",
  serverAlert: "server alert email",
  pool: "track pool email",
  poolInbox: "track pool inbox email",
};

/** Plain text, like the promos: no HTML, images or tracking. */
export function composeAccountEmail(email: AccountEmail): { subject: string; body: string } {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "accountEmails" });
  switch (email.kind) {
    case "verify":
      return {
        subject: t("verify.subject"),
        body: t("verify.body", { name: email.name, url: email.url }),
      };
    case "reset":
      return {
        subject: t("reset.subject"),
        body: t("reset.body", { name: email.name, url: email.url }),
      };
    case "existingAccount":
      return {
        subject: t("existingAccount.subject"),
        body: t("existingAccount.body", {
          name: email.name,
          signInUrl: email.signInUrl,
          resetUrl: email.resetUrl,
        }),
      };
  }
}

/** A plain-text summary of the artist's previous day, with no tracking links. */
export function composeDailyDigestEmail(email: DailyDigestEmail): {
  subject: string;
  body: string;
} {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "dailyDigest" });
  const date = new Intl.DateTimeFormat(defaultLocale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${email.date}T00:00:00.000Z`));
  return {
    subject: t("subject", { date }),
    body: [
      t("greeting", { name: email.name }),
      t("intro", { date }),
      "",
      t("opens", { count: email.opens }),
      ...(email.soundcloud > 0 ? [t("soundcloud", { count: email.soundcloud })] : []),
      t("plays", { count: email.plays }),
      t("feedback", { count: email.feedback }),
      t("replies", { count: email.replies }),
      "",
      t("footer"),
    ].join("\n"),
  };
}

/**
 * Tells an artist their problem report was answered. The answer stays in the
 * app, behind sign-in: the email only points there.
 */
export function composeTicketAnsweredEmail(email: { name: string; url: string }): {
  subject: string;
  body: string;
} {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "ticketEmail" });
  return { subject: t("subject"), body: t("body", { name: email.name, url: email.url }) };
}

function safeDisplayName(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * What happened to one system email. `retryable`: it certainly did not
 * arrive and a later attempt may work. `unknown`: it may have arrived, so it
 * is never sent again on its own.
 */
export type SystemEmailOutcome =
  | { kind: "sent" }
  | { kind: "disabled" }
  | { kind: "not_sent"; code: DeliveryFailureCode; retryable: boolean }
  | { kind: "unknown"; code: DeliveryFailureCode };

function systemOutcomeOf(outcome: SendOutcome): SystemEmailOutcome {
  switch (outcome.kind) {
    case "sent":
      return { kind: "sent" };
    case "not_delivered":
    case "temporary":
      return { kind: "not_sent", code: outcome.code, retryable: true };
    case "rejected":
      return { kind: "not_sent", code: outcome.code, retryable: false };
    case "unknown":
      return { kind: "unknown", code: outcome.code };
  }
}

/**
 * Sends one system email and reports what happened. Never throws and never
 * logs the address or message content.
 */
export async function sendSystemEmail(
  to: { address: string; name: string },
  email: { subject: string; body: string; headers?: ListUnsubscribeHeaders },
  kind: SystemEmailKind,
  deps: {
    account?: SmtpAccount | null;
    adapterFor?: (account: SmtpAccount) => AutomaticChannelAdapter;
  } = {},
): Promise<SystemEmailOutcome> {
  const account = deps.account === undefined ? systemMailAccount(env()) : deps.account;
  if (!account) return { kind: "disabled" };
  const adapterFor = deps.adapterFor ?? ((settings) => new EmailSmtpAdapter(settings));
  const name = safeDisplayName(to.name);
  try {
    const outcome = await adapterFor(account).send({
      messageId: randomUUID(),
      to: name === "" ? { address: to.address } : { address: to.address, name },
      ...email,
    });
    if (outcome.kind === "sent") {
      log.info(`${LOG_SUBJECT[kind]} sent`, { kind });
    } else {
      log.warn(`${LOG_SUBJECT[kind]} not sent`, {
        kind,
        outcome: outcome.kind,
        code: outcome.code,
      });
    }
    return systemOutcomeOf(outcome);
  } catch (error) {
    // The adapter never throws, so this came before anything was sent.
    log.error(`${LOG_SUBJECT[kind]} failed`, { kind, error });
    return { kind: "not_sent", code: "unexpected", retryable: true };
  }
}

/**
 * Sends an account email through the shared, redacted system-mail path, at
 * most `ACCOUNT_EMAILS_PER_ADDRESS` per address and hour. Never throws.
 */
export async function sendAccountEmail(
  to: { address: string; name: string },
  email: AccountEmail,
  deps: {
    account?: SmtpAccount | null;
    adapterFor?: (account: SmtpAccount) => AutomaticChannelAdapter;
    allowSend?: (address: string) => Promise<boolean>;
  } = {},
): Promise<boolean> {
  const account = deps.account === undefined ? systemMailAccount(env()) : deps.account;
  if (!account) return false;
  const allowSend = deps.allowSend ?? takeAccountEmailAllowance;
  let allowed: boolean;
  try {
    allowed = await allowSend(to.address);
  } catch (error) {
    // Without the counter there is no cap, so nothing goes out.
    log.error("account email limit check failed", { kind: email.kind, error });
    return false;
  }
  if (!allowed) {
    log.warn("account email skipped: too many for this address", { kind: email.kind });
    return false;
  }
  const name = safeDisplayName(to.name);
  const outcome = await sendSystemEmail(
    { address: to.address, name },
    composeAccountEmail({ ...email, name }),
    email.kind,
    { account, adapterFor: deps.adapterFor },
  );
  return outcome.kind === "sent";
}
