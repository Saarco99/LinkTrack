import { randomUUID } from "node:crypto";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { deliveryModeOf } from "@/server/domain/message-state";
import {
  checkSmtpConnection,
  composeEmail,
  EmailSmtpAdapter,
  messageIdHeader,
  type SmtpAccount,
  type SmtpTimeouts,
} from "./email-smtp";
import type { OutgoingMessage } from "./types";

// Fictional people and example.com addresses only (CLAUDE.md §9).
const sender = { fromName: "Nova Lights", fromEmail: "nova@example.com" };

function outgoing(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    messageId: randomUUID(),
    to: { address: "avery@example.com", name: "Avery Example" },
    subject: "New track for you",
    body: "Hi Avery,\n\nhere is the new one: https://promo.example.com/l/TOKEN\n\nNova",
    headers: {
      "List-Unsubscribe": "<https://promo.example.com/u/OPTOUT>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    ...overrides,
  };
}

describe("messageIdHeader", () => {
  it("puts LinkTrack's message id at the sender's domain", () => {
    expect(messageIdHeader("0b6f7a52-1d1c-4e55-9a39-7f0e0f5c6a01", "Nova@Example.COM")).toBe(
      "<0b6f7a52-1d1c-4e55-9a39-7f0e0f5c6a01@example.com>",
    );
  });

  it("keeps the header ASCII for an internationalised domain", () => {
    expect(messageIdHeader("id", "nova@bücher.example")).toBe("<id@xn--bcher-kva.example>");
  });
});

describe("composeEmail", () => {
  it("adds the HTML part next to the plain text when there is one", async () => {
    const html =
      '<!doctype html><html><body><a href="https://promo.example.com/l/TOKEN">Listen</a></body></html>';
    const raw = (await composeEmail(sender, outgoing({ html }))).toString("utf8");
    expect(raw).toMatch(/^Content-Type: multipart\/alternative;/m);
    expect(raw).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
    expect(raw).toMatch(/^Content-Type: text\/html; charset=utf-8$/m);
  });

  it("stays plain text without an HTML part", async () => {
    const raw = (await composeEmail(sender, outgoing())).toString("utf8");
    expect(raw).not.toContain("text/html");
  });

  it("writes a plain-text message with our Message-ID and opt-out headers", async () => {
    const message = outgoing();
    const raw = (await composeEmail(sender, message)).toString("utf8");
    const [head = ""] = raw.split("\r\n\r\n");

    expect(head).toContain(`Message-ID: <${message.messageId}@example.com>`);
    expect(head).toContain("From: Nova Lights <nova@example.com>");
    expect(head).toContain("To: Avery Example <avery@example.com>");
    expect(head).toContain("List-Unsubscribe: <https://promo.example.com/u/OPTOUT>");
    expect(head).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    expect(head).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
    expect(head).toMatch(/^Date: /m);
    // No HTML part, no images, no tracking pixel, and nothing that names the software.
    expect(raw).not.toMatch(/text\/html|multipart|<img|X-Mailer/i);
  });

  it("encodes non-ASCII text instead of sending raw bytes", async () => {
    const raw = await composeEmail(
      { fromName: "Nóva Lïghts", fromEmail: "nova@example.com" },
      outgoing({ subject: "Új szám ✨", body: "Szia! Ez az új szám." }),
    );
    expect([...raw].every((byte) => byte < 0x80)).toBe(true);
  });
});

/**
 * A scriptable SMTP server on localhost, to watch the adapter decide what a
 * failure at each step means. `reply` replaces the server's answer to a
 * command (or to the end of the data, under "."); "drop" closes the
 * connection instead of answering, and "hang" never answers.
 */
interface FakeServerScript {
  greeting?: string;
  auth?: boolean;
  reply?: Partial<Record<"AUTH" | "MAIL" | "RCPT" | "DATA" | ".", string | "drop" | "hang">>;
}

const servers: Server[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function fakeSmtpServer(script: FakeServerScript = {}): Promise<number> {
  const server = createServer((socket) => {
    sockets.push(socket);
    // A client that gives up on TLS, or on a failed step, closes with our answer
    // unread, and the system reports that here as a reset. It is part of the
    // test; without a listener it would be an uncaught error.
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "ECONNRESET" && error.code !== "EPIPE") throw error;
    });
    let buffer = "";
    let inData = false;
    const answer = (key: keyof NonNullable<FakeServerScript["reply"]>, normal: string) => {
      const scripted = script.reply?.[key] ?? normal;
      if (scripted === "drop") socket.destroy();
      else if (scripted !== "hang") socket.write(`${scripted}\r\n`);
    };
    socket.write(`${script.greeting ?? "220 fake.example.com ESMTP"}\r\n`);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      let end: number;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            answer(".", "250 2.0.0 Ok: queued");
          }
          continue;
        }
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          socket.write(
            script.auth === false
              ? "250 fake.example.com\r\n"
              : "250-fake.example.com\r\n250 AUTH PLAIN\r\n",
          );
        } else if (verb === "AUTH") answer("AUTH", "235 2.7.0 Authentication successful");
        else if (verb === "MAIL") answer("MAIL", "250 2.1.0 Ok");
        else if (verb === "RCPT") answer("RCPT", "250 2.1.5 Ok");
        else if (verb === "DATA") {
          const scripted = script.reply?.DATA;
          if (scripted === undefined) inData = true;
          answer("DATA", "354 End data with <CR><LF>.<CR><LF>");
        } else if (verb === "QUIT") socket.end("221 2.0.0 Bye\r\n");
        else socket.write("502 5.5.2 Command not recognized\r\n");
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const quick: SmtpTimeouts = {
  connectionTimeout: 1_000,
  greetingTimeout: 1_000,
  socketTimeout: 500,
  dnsTimeout: 1_000,
};

function account(port: number): SmtpAccount {
  return {
    ...sender,
    smtp: {
      host: "127.0.0.1",
      port,
      security: "none",
      username: "nova@example.com",
      password: "fixture-password",
    },
  };
}

const send = async (script: FakeServerScript, message = outgoing()) =>
  new EmailSmtpAdapter(account(await fakeSmtpServer(script)), quick).send(message);

describe("EmailSmtpAdapter", () => {
  it("is the automatic adapter of the email channel", () => {
    const adapter = new EmailSmtpAdapter(account(25));
    expect(adapter.channel).toBe("email");
    expect(adapter.mode).toBe(deliveryModeOf(adapter.channel));
  });

  it("reports the Message-ID it sent", async () => {
    const message = outgoing();
    expect(await send({}, message)).toEqual({
      kind: "sent",
      providerMessageId: `<${message.messageId}@example.com>`,
    });
  });

  it("sends to a server that offers no login", async () => {
    expect(await send({ auth: false })).toMatchObject({ kind: "sent" });
  });

  it("refuses a message it cannot send as it is, without connecting", async () => {
    const adapter = new EmailSmtpAdapter(account(await closedPort()), quick);
    for (const message of [
      outgoing({ messageId: "not-a-uuid" }),
      outgoing({ to: { address: "not an address" } }),
      outgoing({ subject: "Hi\r\nBcc: someone@example.com" }),
      outgoing({ body: "" }),
      outgoing({ headers: { "List-Unsubscribe": "<https://promo.example.com/u/1>\r\nBcc: x" } }),
    ]) {
      expect(await adapter.send(message)).toEqual({ kind: "rejected", code: "invalid_message" });
    }
  });

  describe("not delivered: safe to send again", () => {
    it("when nothing listens on the port", async () => {
      const adapter = new EmailSmtpAdapter(account(await closedPort()), quick);
      expect(await adapter.send(outgoing())).toEqual({
        kind: "not_delivered",
        code: "unreachable",
      });
    });

    it("when the login fails", async () => {
      expect(await send({ reply: { AUTH: "535 5.7.8 Authentication failed" } })).toEqual({
        kind: "not_delivered",
        code: "auth_failed",
      });
    });

    it("when the server never greets", async () => {
      expect(await send({ greeting: "" })).toMatchObject({ kind: "not_delivered" });
    });

    it("when the connection drops before the message starts to go out", async () => {
      expect(await send({ reply: { RCPT: "drop" } })).toEqual({
        kind: "not_delivered",
        code: "connection_lost",
      });
      expect(await send({ reply: { DATA: "drop" } })).toEqual({
        kind: "not_delivered",
        code: "connection_lost",
      });
    });

    it("when the server stops answering before the message starts to go out", async () => {
      expect(await send({ reply: { MAIL: "hang" } })).toEqual({
        kind: "not_delivered",
        code: "timeout",
      });
    });
  });

  describe("temporary or rejected: the server refused", () => {
    it("for now (4xx)", async () => {
      expect(await send({ reply: { RCPT: "451 4.7.1 Greylisted, try again later" } })).toEqual({
        kind: "temporary",
        code: "recipient_refused",
        replyCode: 451,
        enhancedStatus: "4.7.1",
      });
    });

    it("for good (5xx), even at the end of the data", async () => {
      expect(await send({ reply: { MAIL: "550 5.4.5 Daily sending quota exceeded" } })).toEqual({
        kind: "rejected",
        code: "sender_refused",
        replyCode: 550,
        enhancedStatus: "5.4.5",
      });
      expect(await send({ reply: { ".": "554 5.7.1 Message rejected" } })).toEqual({
        kind: "rejected",
        code: "message_refused",
        replyCode: 554,
        enhancedStatus: "5.7.1",
        bounce: { reason: "blocked", status: "5.7.1" },
      });
    });

    it("an unknown recipient (5xx) is a hard bounce", async () => {
      expect(await send({ reply: { RCPT: "550 5.1.1 No such user here" } })).toEqual({
        kind: "rejected",
        code: "recipient_refused",
        replyCode: 550,
        enhancedStatus: "5.1.1",
        bounce: { reason: "address_unknown", status: "5.1.1" },
      });
    });
  });

  describe("unknown: the server may have the message, so never resend", () => {
    it("when the connection drops after the data was sent", async () => {
      expect(await send({ reply: { ".": "drop" } })).toEqual({
        kind: "unknown",
        code: "connection_lost",
      });
    });

    it("when the server never confirms the data", async () => {
      expect(await send({ reply: { ".": "hang" } })).toEqual({ kind: "unknown", code: "timeout" });
    });
  });
});

describe("checkSmtpConnection", () => {
  const server = (port: number) => account(port).smtp;

  it("logs in and quits without sending", async () => {
    expect(await checkSmtpConnection(server(await fakeSmtpServer()), quick)).toBe("ok");
  });

  it("reports a wrong password, a closed port and a server that is not SMTP", async () => {
    const wrongPassword = await fakeSmtpServer({ reply: { AUTH: "535 5.7.8 Bad credentials" } });
    expect(await checkSmtpConnection(server(wrongPassword), quick)).toBe("auth_failed");
    expect(await checkSmtpConnection(server(await closedPort()), quick)).toBe("unreachable");
    const notSmtp = await fakeSmtpServer({ greeting: "* OK IMAP4rev1 ready" });
    expect(await checkSmtpConnection(server(notSmtp), quick)).toBe("protocol_error");
  });

  it("reports TLS spoken to a server that does not speak it", async () => {
    const plain = await fakeSmtpServer();
    expect(await checkSmtpConnection({ ...server(plain), security: "tls" }, quick)).toBe(
      "tls_error",
    );
    expect(await checkSmtpConnection({ ...server(plain), security: "starttls" }, quick)).toBe(
      "tls_error",
    );
  });

  it("reports a host name that does not exist", async () => {
    expect(await checkSmtpConnection({ ...server(25), host: "no-such-host.invalid" }, quick)).toBe(
      "host_not_found",
    );
  });
});
