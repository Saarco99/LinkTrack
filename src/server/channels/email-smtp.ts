import { Readable } from "node:stream";
import { domainToASCII } from "node:url";
import type { SMTPConnectionOptions } from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import { z } from "zod";
import type { MailServerSettings } from "@/server/domain/email-account";
import {
  classifySendFailure,
  connectionFailureOf,
  type ConnectionCheck,
  type SmtpPhase,
} from "./mail-failures";
import type { AutomaticChannelAdapter, OutgoingMessage, SendOutcome } from "./types";

/** The sending side of an email account, with its password decrypted. */
export interface SmtpAccount {
  fromName: string;
  fromEmail: string;
  smtp: MailServerSettings;
}

export interface SmtpTimeouts {
  /** Milliseconds to open the TCP (and TLS) connection. */
  connectionTimeout: number;
  /** Milliseconds to wait for the server's greeting. */
  greetingTimeout: number;
  /** Milliseconds of silence before a connection is given up. */
  socketTimeout: number;
  /** Milliseconds for the DNS lookup. */
  dnsTimeout: number;
}

const SEND_TIMEOUTS: SmtpTimeouts = {
  connectionTimeout: 15_000,
  greetingTimeout: 15_000,
  socketTimeout: 60_000,
  dnsTimeout: 10_000,
};

// The connection test runs while the artist waits for an answer.
const CHECK_TIMEOUTS: SmtpTimeouts = {
  connectionTimeout: 8_000,
  greetingTimeout: 8_000,
  socketTimeout: 8_000,
  dnsTimeout: 5_000,
};

/**
 * `<messageId@from-domain>`: one Message-ID per LinkTrack message, so a
 * retry is recognisable as the same message and replies can be matched
 * through In-Reply-To and References.
 */
export function messageIdHeader(messageId: string, fromEmail: string): string {
  const domain = fromEmail.slice(fromEmail.lastIndexOf("@") + 1).toLowerCase();
  return `<${messageId}@${domainToASCII(domain) || domain}>`;
}

// Header values go out as they are: printable ASCII on one line.
const headerValue = z
  .string()
  .max(2_000)
  .regex(/^[\x20-\x7e]+$/);
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !/[\r\n]/.test(value));

export const outgoingMessageSchema = z.object({
  messageId: z.uuid(),
  to: z.object({
    address: z.string().max(254).regex(z.regexes.email),
    name: oneLine(200).optional(),
  }),
  subject: oneLine(998).pipe(z.string().min(1)),
  body: z.string().min(1).max(100_000),
  html: z.string().min(1).max(200_000).optional(),
  headers: z
    .strictObject({
      "List-Unsubscribe": headerValue.optional(),
      "List-Unsubscribe-Post": headerValue.optional(),
    })
    .optional(),
});

/**
 * Builds the message: plain text, like an email typed by hand
 * (PROJECT_CONTEXT §3.3), and only when the artist turned buttons on, a
 * minimal HTML part with the same words (domain/email-buttons.ts). Never
 * images or a tracking pixel. Nodemailer's own transport would add an
 * X-Mailer header; MailComposer does not.
 */
export function composeEmail(
  sender: Pick<SmtpAccount, "fromName" | "fromEmail">,
  message: OutgoingMessage,
): Promise<Buffer> {
  return new MailComposer({
    from: { name: sender.fromName, address: sender.fromEmail },
    to: message.to.name
      ? { name: message.to.name, address: message.to.address }
      : message.to.address,
    subject: message.subject,
    text: message.body,
    ...(message.html ? { html: message.html } : {}),
    messageId: messageIdHeader(message.messageId, sender.fromEmail),
    headers: { ...message.headers },
    textEncoding: "quoted-printable",
  })
    .compile()
    .build();
}

function connectionOptions(
  server: MailServerSettings,
  timeouts: SmtpTimeouts,
): SMTPConnectionOptions {
  return {
    host: server.host,
    port: server.port,
    secure: server.security === "tls",
    requireTLS: server.security === "starttls",
    ignoreTLS: server.security === "none",
    tls: { minVersion: "TLSv1.2" },
    // The greeting name lands in the Received header of every message. The
    // default is this machine's host name, which can name the artist's own
    // computer; an address literal says nothing (Thunderbird does the same).
    name: "[127.0.0.1]",
    // Nodemailer's logs can hold addresses and, with debug, the whole message.
    logger: false,
    debug: false,
    transactionLog: false,
    ...timeouts,
  };
}

type Step = <T>(
  start: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
) => Promise<T>;

/**
 * Opens a connection whose every step fails as soon as the connection does.
 * SMTPConnection reports some failures through the step's callback and others
 * only as an `error` or `end` event, so each step races both.
 */
function openSession(options: SMTPConnectionOptions) {
  const connection = new SMTPConnection(options);
  let fail: (error: unknown) => void = () => undefined;
  const failure = new Promise<never>((_resolve, reject) => {
    fail = reject;
  });
  // The listeners stay for the life of the connection: an `error` event with no
  // listener would crash the process. This handler only marks a late failure,
  // after the last step, as seen.
  failure.catch(() => undefined);
  connection.on("error", (error: unknown) => fail(error));
  connection.once("end", () =>
    fail(Object.assign(new Error("connection closed"), { code: "ECONNECTION" })),
  );
  const step: Step = (start) => Promise.race([new Promise(start), failure]);
  return { connection, step };
}

async function connectAndLogin(
  connection: SMTPConnection,
  step: Step,
  server: MailServerSettings,
  onConnected: () => void,
): Promise<void> {
  await step<void>((resolve, reject) =>
    connection.connect((error) => (error ? reject(error) : resolve())),
  );
  onConnected();
  // As Nodemailer's own transport does: a server that offers no AUTH is not
  // asked to log in.
  if (!connection.allowsAuth) return;
  await step<void>((resolve, reject) =>
    connection.login({ user: server.username, pass: server.password }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
}

/**
 * Connects and logs in, then quits, without sending anything. Short timeouts:
 * the artist is waiting on the settings page.
 */
export async function checkSmtpConnection(
  server: MailServerSettings,
  timeouts: SmtpTimeouts = CHECK_TIMEOUTS,
): Promise<ConnectionCheck> {
  const { connection, step } = openSession(connectionOptions(server, timeouts));
  try {
    await connectAndLogin(connection, step, server, () => undefined);
    connection.quit();
    return "ok";
  } catch (error) {
    connection.close();
    return connectionFailureOf(error);
  }
}

/**
 * Sends through the account's own SMTP server, one recipient per message
 * (CLAUDE.md §4). It opens a connection per message: sends are spaced
 * 30 seconds or more apart, so there is nothing to reuse.
 *
 * Never logs: the caller logs the outcome, which holds codes only.
 */
export class EmailSmtpAdapter implements AutomaticChannelAdapter {
  readonly channel = "email" as const;
  readonly mode = "automatic" as const;

  constructor(
    private readonly account: SmtpAccount,
    private readonly timeouts: SmtpTimeouts = SEND_TIMEOUTS,
  ) {}

  async send(message: OutgoingMessage): Promise<SendOutcome> {
    const parsed = outgoingMessageSchema.safeParse(message);
    if (!parsed.success) return { kind: "rejected", code: "invalid_message" };
    let raw: Buffer;
    try {
      raw = await composeEmail(this.account, parsed.data);
    } catch {
      return { kind: "rejected", code: "invalid_message" };
    }

    const { connection, step } = openSession(connectionOptions(this.account.smtp, this.timeouts));
    let phase: SmtpPhase = "connect";
    try {
      await connectAndLogin(connection, step, this.account.smtp, () => {
        phase = "login";
      });
      phase = "envelope";
      // Nodemailer reads the message only after the server answered DATA with
      // 354, so the first read marks the moment the server may start to hold
      // it. Until then a failure is safe to retry; after it, it is not.
      const content = new Readable({
        read() {
          phase = "content";
          this.push(raw);
          this.push(null);
        },
      });
      await step((resolve, reject) =>
        connection.send(
          { from: this.account.fromEmail, to: [parsed.data.to.address] },
          content,
          (error, info) => (error ? reject(error) : resolve(info)),
        ),
      );
      connection.quit();
      return {
        kind: "sent",
        providerMessageId: messageIdHeader(message.messageId, this.account.fromEmail),
      };
    } catch (error) {
      connection.close();
      return classifySendFailure(phase, error);
    }
  }
}
