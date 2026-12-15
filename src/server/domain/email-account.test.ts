import { describe, expect, expectTypeOf, it } from "vitest";
import { fieldErrorsOf } from "@/lib/form";
import type { connectionSecurity } from "@/server/db/schema/channels";
import {
  EMAIL_ACCOUNT_DEFAULTS,
  emailAccountInputSchema,
  type ConnectionSecurity,
} from "./email-account";

// Fictional values only (CLAUDE.md §9).
const smtpOnly = {
  fromName: "Nova Lights",
  fromEmail: "nova@example.com",
  smtpHost: "smtp.example.com",
  smtpPort: "587",
  smtpSecurity: "starttls",
  smtpUsername: "nova@example.com",
  smtpPassword: "app password with spaces ",
  imapSecurity: "tls",
  dailyCap: "50",
  paceMinSeconds: "30",
  paceMaxSeconds: "90",
};

const withImap = {
  ...smtpOnly,
  imapHost: "imap.example.com",
  imapPort: "993",
  imapUsername: "nova@example.com",
  imapPassword: "imap-secret",
};

function without(input: Record<string, string>, ...names: string[]) {
  return Object.fromEntries(Object.entries(input).filter(([name]) => !names.includes(name)));
}

function errorsOf(input: Record<string, string>, stored: { smtp: boolean; imap: boolean } | null) {
  const result = emailAccountInputSchema(stored).safeParse(input);
  return result.success ? {} : fieldErrorsOf(result.error);
}

describe("emailAccountInputSchema", () => {
  it("keeps the database enum and the form choices in step", () => {
    expectTypeOf<ConnectionSecurity>().toEqualTypeOf<
      (typeof connectionSecurity.enumValues)[number]
    >();
  });

  it("reads a new SMTP-only account, keeping the password exactly as typed", () => {
    expect(emailAccountInputSchema(null).parse(smtpOnly)).toEqual({
      fromName: "Nova Lights",
      fromEmail: "nova@example.com",
      smtp: {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
        username: "nova@example.com",
        password: "app password with spaces ",
      },
      imap: null,
      dailyCap: 50,
      paceMinSeconds: 30,
      paceMaxSeconds: 90,
    });
  });

  it("reads IMAP settings when they are complete", () => {
    expect(emailAccountInputSchema(null).parse(withImap).imap).toEqual({
      host: "imap.example.com",
      port: 993,
      security: "tls",
      username: "nova@example.com",
      password: "imap-secret",
    });
  });

  it("requires every IMAP field once one is filled in", () => {
    expect(errorsOf({ ...smtpOnly, imapHost: "imap.example.com" }, null)).toEqual({
      imapPort: "required",
      imapUsername: "required",
      imapPassword: "required",
    });
  });

  it("requires passwords for a new account, and keeps stored ones when left blank", () => {
    const blankPasswords = without(withImap, "smtpPassword", "imapPassword");
    expect(errorsOf(blankPasswords, null)).toEqual({
      smtpPassword: "required",
      imapPassword: "required",
    });
    const parsed = emailAccountInputSchema({ smtp: true, imap: true }).parse(blankPasswords);
    expect(parsed.smtp.password).toBeUndefined();
    expect(parsed.imap?.password).toBeUndefined();
    // Adding IMAP to an account that had none still needs its password.
    expect(errorsOf(blankPasswords, { smtp: true, imap: false })).toEqual({
      imapPassword: "required",
    });
  });

  it("takes the address out of a pasted 'Name <address>'", () => {
    const parsed = emailAccountInputSchema(null).parse({
      ...smtpOnly,
      fromEmail: "Nova Lights <nova@example.com>",
    });
    expect(parsed.fromEmail).toBe("nova@example.com");
  });

  it("keeps the From name on one line, so it cannot add headers", () => {
    const parsed = emailAccountInputSchema(null).parse({
      ...smtpOnly,
      fromName: "Nova\r\nBcc: someone@example.com",
    });
    expect(parsed.fromName).toBe("Nova Bcc: someone@example.com");
  });

  it("refuses invalid addresses, hosts, ports and choices", () => {
    expect(
      errorsOf(
        {
          ...smtpOnly,
          fromEmail: "not an address",
          smtpHost: "smtp://smtp.example.com",
          smtpPort: "70000",
          smtpSecurity: "ssl",
          smtpUsername: "nova\u0000@example.com",
        },
        null,
      ),
    ).toEqual({
      fromEmail: "invalidEmail",
      smtpHost: "invalidHost",
      smtpPort: "outOfRange",
      smtpSecurity: "invalidChoice",
      smtpUsername: "invalidText",
    });
  });

  it("reports missing required fields", () => {
    expect(errorsOf({}, null)).toEqual({
      fromName: "required",
      fromEmail: "required",
      smtpHost: "required",
      smtpPort: "required",
      smtpSecurity: "invalidChoice",
      smtpUsername: "required",
      dailyCap: "required",
      paceMinSeconds: "required",
      paceMaxSeconds: "required",
    });
  });

  it("keeps the daily cap within 1 to 2,000", () => {
    expect(errorsOf({ ...smtpOnly, dailyCap: "0" }, null)).toEqual({ dailyCap: "outOfRange" });
    expect(errorsOf({ ...smtpOnly, dailyCap: "2001" }, null)).toEqual({ dailyCap: "outOfRange" });
    expect(errorsOf({ ...smtpOnly, dailyCap: "2000" }, null)).toEqual({});
    expect(errorsOf({ ...smtpOnly, dailyCap: "ten" }, null)).toEqual({
      dailyCap: "invalidNumber",
    });
  });

  it("keeps a minimum gap between sends, and the maximum above the minimum", () => {
    expect(errorsOf({ ...smtpOnly, paceMinSeconds: "0" }, null)).toEqual({
      paceMinSeconds: "outOfRange",
    });
    expect(errorsOf({ ...smtpOnly, paceMinSeconds: "90", paceMaxSeconds: "30" }, null)).toEqual({
      paceMaxSeconds: "paceOrder",
    });
    expect(errorsOf({ ...smtpOnly, paceMinSeconds: "45", paceMaxSeconds: "45" }, null)).toEqual({});
  });

  it("accepts the defaults offered to a new account", () => {
    expect(
      errorsOf(
        {
          ...smtpOnly,
          smtpPort: String(EMAIL_ACCOUNT_DEFAULTS.smtpPort),
          smtpSecurity: EMAIL_ACCOUNT_DEFAULTS.smtpSecurity,
          dailyCap: String(EMAIL_ACCOUNT_DEFAULTS.dailyCap),
          paceMinSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMinSeconds),
          paceMaxSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMaxSeconds),
        },
        null,
      ),
    ).toEqual({});
  });
});
