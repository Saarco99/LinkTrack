import { EMAIL_ACCOUNT_DEFAULTS, type ConnectionSecurity } from "./email-account";

/*
 * Guided email setup for artists who do not know what SMTP is: they pick
 * their provider and paste one app password, and LinkTrack fills in the rest.
 * Server settings checked against each provider's help pages on 2026-12-15
 * (docs/PROJECT_CONTEXT.md §3.3).
 */

/** Providers that still accept an app password from other apps. */
export const GUIDED_PROVIDERS = ["gmail", "icloud", "yahoo"] as const;
export type GuidedProvider = (typeof GUIDED_PROVIDERS)[number];

/**
 * Outlook.com stopped accepting passwords and app passwords from other apps
 * on 2024-09-16; it needs "Sign in with Microsoft" (OAuth), which comes later.
 */
export type DetectedProvider = GuidedProvider | "outlook";

interface Server {
  host: string;
  port: number;
  security: ConnectionSecurity;
}

export interface ProviderPreset {
  smtp: Server;
  imap: Server;
  /** Where the artist creates an app password. */
  appPasswordUrl: string;
  domains: readonly string[];
}

export const PROVIDER_PRESETS: Record<GuidedProvider, ProviderPreset> = {
  gmail: {
    smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
    imap: { host: "imap.gmail.com", port: 993, security: "tls" },
    appPasswordUrl: "https://myaccount.google.com/apppasswords",
    domains: ["gmail.com", "googlemail.com"],
  },
  icloud: {
    smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" },
    imap: { host: "imap.mail.me.com", port: 993, security: "tls" },
    appPasswordUrl: "https://account.apple.com/account/manage",
    domains: ["icloud.com", "me.com", "mac.com"],
  },
  yahoo: {
    smtp: { host: "smtp.mail.yahoo.com", port: 465, security: "tls" },
    imap: { host: "imap.mail.yahoo.com", port: 993, security: "tls" },
    appPasswordUrl: "https://login.yahoo.com/account/security",
    domains: ["yahoo.com", "ymail.com", "rocketmail.com"],
  },
};

const OUTLOOK_DOMAINS = ["outlook.com", "hotmail.com", "live.com", "msn.com"];

function matches(domain: string, base: string): boolean {
  // Country versions such as yahoo.co.uk or hotmail.fr share the provider.
  const name = base.split(".")[0] ?? base;
  return domain === base || domain.startsWith(`${name}.`);
}

/** Guesses the provider from the address, so the artist rarely has to choose. */
export function detectProvider(email: string): DetectedProvider | null {
  const domain = email.trim().toLowerCase().split("@")[1];
  if (!domain) return null;
  for (const provider of GUIDED_PROVIDERS) {
    if (PROVIDER_PRESETS[provider].domains.some((base) => matches(domain, base))) return provider;
  }
  if (OUTLOOK_DOMAINS.some((base) => matches(domain, base))) return "outlook";
  return null;
}

/** Which preset stored settings came from, to reopen the guided form; null for custom ones. */
export function presetOf(smtp: { host: string; port: number }): GuidedProvider | null {
  return (
    GUIDED_PROVIDERS.find(
      (provider) =>
        PROVIDER_PRESETS[provider].smtp.host === smtp.host &&
        PROVIDER_PRESETS[provider].smtp.port === smtp.port,
    ) ?? null
  );
}

/**
 * The full settings form input for a guided setup, for `emailAccountInputSchema`.
 * Both servers log in with the address and the same app password. App
 * passwords are shown in groups ("abcd efgh ijkl mnop") and work without the
 * spaces, so they are removed. A missing password keeps the stored one.
 */
export function guidedAccountInput(
  provider: GuidedProvider,
  input: { fromName?: string; fromEmail?: string; appPassword?: string },
): Record<string, string> {
  const preset = PROVIDER_PRESETS[provider];
  const email = input.fromEmail?.trim() ?? "";
  const password = input.appPassword?.replace(/\s+/g, "") ?? "";
  const fields: Record<string, string> = {
    smtpHost: preset.smtp.host,
    smtpPort: String(preset.smtp.port),
    smtpSecurity: preset.smtp.security,
    imapHost: preset.imap.host,
    imapPort: String(preset.imap.port),
    imapSecurity: preset.imap.security,
    dailyCap: String(EMAIL_ACCOUNT_DEFAULTS.dailyCap),
    paceMinSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMinSeconds),
    paceMaxSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMaxSeconds),
  };
  const name = input.fromName?.trim() ?? "";
  if (name !== "") fields.fromName = name;
  if (email !== "") {
    fields.fromEmail = email;
    fields.smtpUsername = email;
    fields.imapUsername = email;
  }
  if (password !== "") {
    fields.smtpPassword = password;
    fields.imapPassword = password;
  }
  return fields;
}
