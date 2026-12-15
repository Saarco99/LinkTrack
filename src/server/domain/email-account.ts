import { z } from "zod";
import { normalizeEmail, normalizeSingleLineText } from "./contacts/normalize";

/** Mirrors the `connection_security` Postgres enum; the test fails to compile if they drift. */
export const CONNECTION_SECURITIES = ["tls", "starttls", "none"] as const;
export type ConnectionSecurity = (typeof CONNECTION_SECURITIES)[number];

/** How to reach and log in to one mail server. The password is plain text: server-side only. */
export interface MailServerSettings {
  host: string;
  port: number;
  security: ConnectionSecurity;
  username: string;
  password: string;
}

/**
 * Defaults for a new account. The cap and pacing are the maintainer's
 * decisions (ADR-0003, 2026-12-15): far below any provider's limit, and
 * spaced like a person sending one message at a time.
 */
export const EMAIL_ACCOUNT_DEFAULTS = {
  smtpPort: 587,
  smtpSecurity: "starttls",
  imapSecurity: "tls",
  dailyCap: 50,
  paceMinSeconds: 30,
  paceMaxSeconds: 90,
} as const satisfies Record<string, number | ConnectionSecurity>;

export const EMAIL_ACCOUNT_LIMITS = {
  dailyCap: { min: 1, max: 2000 },
  // At least a few seconds between two sends, so LinkTrack never bursts like a
  // bulk mailer (CLAUDE.md §2.6); at most an hour.
  paceSeconds: { min: 10, max: 3600 },
} as const;

/** Text fields of the settings form, read with `readForm`. */
export const EMAIL_ACCOUNT_FIELDS = [
  "fromName",
  "fromEmail",
  "smtpHost",
  "smtpPort",
  "smtpSecurity",
  "smtpUsername",
  "imapHost",
  "imapPort",
  "imapSecurity",
  "imapUsername",
  "dailyCap",
  "paceMinSeconds",
  "paceMaxSeconds",
] as const;

/** Read as typed, never trimmed, and never sent back to the browser. */
export const EMAIL_ACCOUNT_PASSWORD_FIELDS = ["smtpPassword", "imapPassword"] as const;

/** A server's settings as entered. No password means "keep the stored one". */
export type MailServerInput = Omit<MailServerSettings, "password"> & { password?: string };

export interface EmailAccountInput {
  fromName: string;
  fromEmail: string;
  smtp: MailServerInput;
  /** Null turns reply detection off. */
  imap: MailServerInput | null;
  dailyCap: number;
  paceMinSeconds: number;
  paceMaxSeconds: number;
}

/** Which passwords the account already has, so a blank field can keep them. */
export interface StoredPasswords {
  smtp: boolean;
  imap: boolean;
}

const tooLong = { error: "tooLong" } as const;
const outOfRange = { error: "outOfRange" } as const;

const requiredText = (max: number) =>
  z.string({ error: "required" }).min(1, { error: "required" }).max(max, tooLong);

const wholeNumber = (min: number, max: number) =>
  z
    .string({ error: "required" })
    .regex(/^\d{1,6}$/, { error: "invalidNumber" })
    .transform(Number)
    .pipe(z.number().min(min, outOfRange).max(max, outOfRange));

const host = z
  .string({ error: "required" })
  .max(253, tooLong)
  .pipe(z.hostname({ error: "invalidHost" }));
const port = wholeNumber(1, 65_535);
const security = z.enum(CONNECTION_SECURITIES, { error: "invalidChoice" });
// Usernames go to the server as typed; control characters never belong in one.
const username = z
  .string({ error: "required" })
  .max(320, tooLong)
  .refine((value) => !/\p{Cc}/u.test(value), { error: "invalidText" });
const password = z.string({ error: "required" }).max(500, tooLong);
const paceSeconds = wholeNumber(
  EMAIL_ACCOUNT_LIMITS.paceSeconds.min,
  EMAIL_ACCOUNT_LIMITS.paceSeconds.max,
);

// The From name ends up in a header: one line, no control characters.
const fromName = requiredText(100)
  .transform(normalizeSingleLineText)
  .pipe(z.string().min(1, { error: "required" }));

const fromEmail = requiredText(320).transform((value, ctx) => {
  const result = normalizeEmail(value);
  if (!result.ok) {
    ctx.addIssue({
      code: "custom",
      message: result.error === "too_long" ? "tooLong" : "invalidEmail",
    });
    return z.NEVER;
  }
  return result.value.address;
});

/**
 * Validates the email account form. Error messages are codes the UI
 * translates. Blank fields arrive as undefined (see `readForm`). IMAP is all
 * or nothing, like the database check: any IMAP field filled in makes the
 * others required. The security select always has a value, so it does not
 * count.
 */
export function emailAccountInputSchema(stored: StoredPasswords | null) {
  return z
    .object({
      fromName,
      fromEmail,
      smtpHost: host,
      smtpPort: port,
      smtpSecurity: security,
      smtpUsername: username,
      smtpPassword: password.optional(),
      imapHost: host.optional(),
      imapPort: port.optional(),
      imapSecurity: security.optional(),
      imapUsername: username.optional(),
      imapPassword: password.optional(),
      dailyCap: wholeNumber(EMAIL_ACCOUNT_LIMITS.dailyCap.min, EMAIL_ACCOUNT_LIMITS.dailyCap.max),
      paceMinSeconds: paceSeconds,
      paceMaxSeconds: paceSeconds,
    })
    .superRefine((input, ctx) => {
      const required = (path: string) =>
        ctx.addIssue({ code: "custom", path: [path], message: "required" });
      if (input.smtpPassword === undefined && !stored?.smtp) required("smtpPassword");

      const imapGiven = [
        input.imapHost,
        input.imapPort,
        input.imapUsername,
        input.imapPassword,
      ].some((value) => value !== undefined);
      if (imapGiven) {
        if (input.imapHost === undefined) required("imapHost");
        if (input.imapPort === undefined) required("imapPort");
        if (input.imapUsername === undefined) required("imapUsername");
        if (input.imapPassword === undefined && !stored?.imap) required("imapPassword");
      }

      if (input.paceMaxSeconds < input.paceMinSeconds) {
        ctx.addIssue({ code: "custom", path: ["paceMaxSeconds"], message: "paceOrder" });
      }
    })
    .transform((input): EmailAccountInput => ({
      fromName: input.fromName,
      fromEmail: input.fromEmail,
      smtp: {
        host: input.smtpHost,
        port: input.smtpPort,
        security: input.smtpSecurity,
        username: input.smtpUsername,
        password: input.smtpPassword,
      },
      imap:
        input.imapHost !== undefined &&
        input.imapPort !== undefined &&
        input.imapUsername !== undefined
          ? {
              host: input.imapHost,
              port: input.imapPort,
              security: input.imapSecurity ?? EMAIL_ACCOUNT_DEFAULTS.imapSecurity,
              username: input.imapUsername,
              password: input.imapPassword,
            }
          : null,
      dailyCap: input.dailyCap,
      paceMinSeconds: input.paceMinSeconds,
      paceMaxSeconds: input.paceMaxSeconds,
    }));
}
