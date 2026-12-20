import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import type { SmtpAccount } from "@/server/channels/email-smtp";
import type {
  AutomaticChannelAdapter,
  OutgoingMessage,
  SendOutcome,
} from "@/server/channels/types";
import {
  composeAccountEmail,
  composeDailyDigestEmail,
  composeTicketAnsweredEmail,
  sendAccountEmail,
  sendSystemEmail,
  systemMailAccount,
} from "./system-mail";

const required = {
  DATABASE_URL: "postgres://linktrack:linktrack@localhost:5432/linktrack",
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "a".repeat(32),
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

const account: SmtpAccount = {
  fromName: "LinkTrack",
  fromEmail: "accounts@example.com",
  smtp: { host: "localhost", port: 1025, security: "none", username: "", password: "" },
};

function recordingAdapter(outcome: SendOutcome) {
  const sent: OutgoingMessage[] = [];
  const adapter: AutomaticChannelAdapter = {
    channel: "email",
    mode: "automatic",
    send: async (message) => {
      sent.push(message);
      return outcome;
    },
  };
  return { sent, adapterFor: () => adapter };
}

describe("systemMailAccount", () => {
  it("is null until a host and a From address are set", () => {
    expect(systemMailAccount(parseEnv(required))).toBeNull();
  });

  it("builds the sending account from the environment", () => {
    const config = parseEnv({
      ...required,
      SYSTEM_SMTP_HOST: "smtp.example.com",
      SYSTEM_SMTP_USERNAME: "accounts@example.com",
      SYSTEM_SMTP_PASSWORD: "app-password",
      SYSTEM_MAIL_FROM: "accounts@example.com",
      SYSTEM_MAIL_FROM_NAME: "Studio Mail",
    });
    expect(systemMailAccount(config)).toEqual({
      fromName: "Studio Mail",
      fromEmail: "accounts@example.com",
      smtp: {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
        username: "accounts@example.com",
        password: "app-password",
      },
    });
  });
});

describe("composeAccountEmail", () => {
  it("puts the link in a plain-text confirmation email", () => {
    const email = composeAccountEmail({
      kind: "verify",
      name: "Nova",
      url: "https://linktrack.example.com/api/auth/verify-email?token=abc",
    });
    expect(email.subject).toBe("Confirm your email for LinkTrack");
    expect(email.body).toContain("Hi Nova,");
    expect(email.body).toContain("https://linktrack.example.com/api/auth/verify-email?token=abc");
  });

  it("tells an existing account holder how to sign in or reset", () => {
    const email = composeAccountEmail({
      kind: "existingAccount",
      name: "Nova",
      signInUrl: "https://linktrack.example.com/sign-in",
      resetUrl: "https://linktrack.example.com/forgot-password",
    });
    expect(email.body).toContain("https://linktrack.example.com/sign-in");
    expect(email.body).toContain("https://linktrack.example.com/forgot-password");
  });
});

describe("composeTicketAnsweredEmail", () => {
  it("says there is an answer and links to it, without the answer itself", () => {
    const email = composeTicketAnsweredEmail({
      name: "Nova",
      url: "https://app.example.com/help/report",
    });
    expect(email.subject).toBe("Your LinkTrack problem report has an answer");
    expect(email.body).toContain("Hi Nova,");
    expect(email.body).toContain("https://app.example.com/help/report");
  });
});

describe("sendAccountEmail", () => {
  const allowSend = async () => true;

  it("sends nothing once the address has had its account emails for the hour", async () => {
    const { sent, adapterFor } = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    const asked: string[] = [];
    const ok = await sendAccountEmail(
      { address: "nova@example.com", name: "Nova" },
      { kind: "reset", name: "Nova", url: "https://linktrack.example.com/reset" },
      {
        account,
        adapterFor,
        allowSend: async (address) => {
          asked.push(address);
          return false;
        },
      },
    );
    expect(ok).toBe(false);
    expect(asked).toEqual(["nova@example.com"]);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing when the limit cannot be checked", async () => {
    const { sent, adapterFor } = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    const ok = await sendAccountEmail(
      { address: "nova@example.com", name: "Nova" },
      { kind: "verify", name: "Nova", url: "https://linktrack.example.com/v" },
      {
        account,
        adapterFor,
        allowSend: async () => {
          throw new Error("database is down");
        },
      },
    );
    expect(ok).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("sends one message to one person and reports success", async () => {
    const { sent, adapterFor } = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    const ok = await sendAccountEmail(
      { address: "nova@example.com", name: "Nova" },
      { kind: "reset", name: "Nova", url: "https://linktrack.example.com/reset" },
      { account, adapterFor, allowSend },
    );
    expect(ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toEqual({ address: "nova@example.com", name: "Nova" });
    expect(sent[0]?.subject).toBe("Reset your LinkTrack password");
  });

  it("flattens a display name with line breaks instead of failing", async () => {
    const { sent, adapterFor } = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    await sendAccountEmail(
      { address: "nova@example.com", name: "Nova\r\nBcc: x@example.com" },
      { kind: "verify", name: "ignored", url: "https://linktrack.example.com/v" },
      { account, adapterFor, allowSend },
    );
    expect(sent[0]?.to.name).toBe("Nova Bcc: x@example.com");
    expect(sent[0]?.body).toContain("Hi Nova Bcc: x@example.com,");
  });

  it("reports a refused message and sends nothing without a mailer", async () => {
    const refused = recordingAdapter({ kind: "rejected", code: "recipient_refused" });
    expect(
      await sendAccountEmail(
        { address: "nova@example.com", name: "Nova" },
        { kind: "verify", name: "Nova", url: "https://linktrack.example.com/v" },
        { account, adapterFor: refused.adapterFor, allowSend },
      ),
    ).toBe(false);

    const off = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    expect(
      await sendAccountEmail(
        { address: "nova@example.com", name: "Nova" },
        { kind: "verify", name: "Nova", url: "https://linktrack.example.com/v" },
        { account: null, adapterFor: off.adapterFor, allowSend },
      ),
    ).toBe(false);
    expect(off.sent).toHaveLength(0);
  });
});

describe("daily digest email", () => {
  it("composes a plain-text summary with the previous day's totals", () => {
    const email = composeDailyDigestEmail({
      name: "Nova",
      date: "2026-12-15",
      opens: 3,
      soundcloud: 0,
      plays: 2,
      feedback: 1,
      replies: 4,
    });

    expect(email.subject).toContain("Yesterday on LinkTrack");
    expect(email.body).toContain("Hi Nova,");
    expect(email.body).toContain("Link opens: 3");
    expect(email.body).toContain("Plays: 2");
    expect(email.body).toContain("Feedback: 1");
    expect(email.body).toContain("Replies: 4");
    expect(email.body).not.toContain("http");
    expect(email.body).not.toContain("<");
    expect(email.body).not.toContain("SoundCloud");
  });

  it("names presses on the SoundCloud link apart from plays, when there are any", () => {
    const email = composeDailyDigestEmail({
      name: "Nova",
      date: "2026-12-15",
      opens: 3,
      soundcloud: 2,
      plays: 0,
      feedback: 0,
      replies: 0,
    });
    expect(email.body).toContain("Link opens: 3\nWent to SoundCloud: 2\nPlays: 0");
  });

  it("sends through the instance adapter with a sanitized display name", async () => {
    const { sent, adapterFor } = recordingAdapter({ kind: "sent", providerMessageId: "<x>" });
    const accepted = await sendSystemEmail(
      { address: "nova@example.com", name: "Nova\r\nBcc: other@example.com" },
      { subject: "Digest", body: "Yesterday's activity" },
      "dailyDigest",
      { account, adapterFor },
    );

    expect(accepted).toEqual({ kind: "sent" });
    expect(sent[0]?.to).toEqual({
      address: "nova@example.com",
      name: "Nova Bcc: other@example.com",
    });
    expect(sent[0]?.subject).toBe("Digest");
  });

  it("tells a retryable failure from a final one", async () => {
    const send = (outcome: SendOutcome) =>
      sendSystemEmail(
        { address: "nova@example.com", name: "Nova" },
        { subject: "Digest", body: "Yesterday's activity" },
        "dailyDigest",
        { account, adapterFor: recordingAdapter(outcome).adapterFor },
      );
    await expect(send({ kind: "temporary", code: "message_refused" })).resolves.toEqual({
      kind: "not_sent",
      code: "message_refused",
      retryable: true,
    });
    await expect(send({ kind: "not_delivered", code: "unreachable" })).resolves.toEqual({
      kind: "not_sent",
      code: "unreachable",
      retryable: true,
    });
    await expect(send({ kind: "rejected", code: "recipient_refused" })).resolves.toEqual({
      kind: "not_sent",
      code: "recipient_refused",
      retryable: false,
    });
    await expect(send({ kind: "unknown", code: "connection_lost" })).resolves.toEqual({
      kind: "unknown",
      code: "connection_lost",
    });
    await expect(
      sendSystemEmail(
        { address: "nova@example.com", name: "Nova" },
        { subject: "Digest", body: "Yesterday's activity" },
        "dailyDigest",
        { account: null },
      ),
    ).resolves.toEqual({ kind: "disabled" });
  });
});
