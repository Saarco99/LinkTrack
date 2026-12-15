import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { checkSmtpConnection, EmailSmtpAdapter } from "./email-smtp";

// Mailpit accepts any login and speaks no TLS (docker-compose.dev.yml).
const smtp = {
  host: MAILPIT_SMTP_HOST,
  port: MAILPIT_SMTP_PORT,
  security: "none" as const,
  username: "nova@example.com",
  password: "mailpit-accepts-anything",
};
const caught: string[] = [];

afterAll(() => deleteMessages(caught));

describe("EmailSmtpAdapter against Mailpit", () => {
  it("passes the connection check", async () => {
    expect(await checkSmtpConnection(smtp)).toBe("ok");
  });

  it("delivers one plain-text message with our Message-ID and opt-out headers", async () => {
    const adapter = new EmailSmtpAdapter({
      fromName: "Nova Lights",
      fromEmail: "nova@example.com",
      smtp,
    });
    const messageId = randomUUID();
    const outcome = await adapter.send({
      messageId,
      to: { address: "avery@example.com", name: "Avery Example" },
      subject: "Night Drive (Extended Mix)",
      body: "Hi Avery,\n\nmy new track: https://promo.example.com/l/TOKEN\n\nNova",
      headers: {
        "List-Unsubscribe": "<https://promo.example.com/u/OPTOUT>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    expect(outcome).toEqual({ kind: "sent", providerMessageId: `<${messageId}@example.com>` });

    const message = await waitForMessage(`message-id:"${messageId}@example.com"`);
    caught.push(message.id);
    expect(message.headers["Message-Id"]).toEqual([`<${messageId}@example.com>`]);
    expect(message.headers["List-Unsubscribe"]).toEqual(["<https://promo.example.com/u/OPTOUT>"]);
    expect(message.headers["List-Unsubscribe-Post"]).toEqual(["List-Unsubscribe=One-Click"]);
    expect(message.headers.From).toEqual(["Nova Lights <nova@example.com>"]);
    expect(message.headers.To).toEqual(["Avery Example <avery@example.com>"]);
    expect(message.headers["Content-Type"]?.[0]).toMatch(/^text\/plain/);
    expect(message.text).toContain("my new track: https://promo.example.com/l/TOKEN");
  });
});
