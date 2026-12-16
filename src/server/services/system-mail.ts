import { randomUUID } from "node:crypto";
import { createTranslator } from "next-intl";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { env, type Env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { EmailSmtpAdapter, type SmtpAccount } from "@/server/channels/email-smtp";
import type { AutomaticChannelAdapter } from "@/server/channels/types";

const log = logger.child({ component: "system-mail" });

/**
 * The instance's own mailbox, used only for account emails (address
 * confirmation, password reset). Artists' promos never go through it: they
 * leave from each artist's own account. Null when the instance has none.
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

/**
 * Sends one account email and reports whether the server accepted it. Never
 * throws and never logs the address or the link, which carries a token.
 */
export async function sendAccountEmail(
  to: { address: string; name: string },
  email: AccountEmail,
  deps: {
    account?: SmtpAccount | null;
    adapterFor?: (account: SmtpAccount) => AutomaticChannelAdapter;
  } = {},
): Promise<boolean> {
  const account = deps.account === undefined ? systemMailAccount(env()) : deps.account;
  if (!account) return false;
  const adapterFor = deps.adapterFor ?? ((settings) => new EmailSmtpAdapter(settings));
  // A display name is free text from the sign-up form; a line break in it
  // would make the adapter refuse the message.
  const name = to.name
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 200);
  try {
    const outcome = await adapterFor(account).send({
      messageId: randomUUID(),
      to: name === "" ? { address: to.address } : { address: to.address, name },
      ...composeAccountEmail({ ...email, name }),
    });
    if (outcome.kind === "sent") {
      log.info("account email sent", { kind: email.kind });
      return true;
    }
    log.warn("account email not sent", {
      kind: email.kind,
      outcome: outcome.kind,
      code: outcome.code,
    });
    return false;
  } catch (error) {
    log.error("account email failed", { kind: email.kind, error });
    return false;
  }
}
