import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import type { BounceHeaders } from "@/server/domain/bounces";
import type { MailServerSettings } from "@/server/domain/email-account";
import { parseFields } from "@/server/domain/mime";
import {
  AUTOMATIC_ANSWER_HEADERS,
  isAutomaticAnswer,
  REPLY_BATCH_SIZE,
  type SyncPlan,
} from "@/server/domain/replies";
import {
  connectionFailureOf,
  type ConnectionCheck,
  type ConnectionFailureCode,
} from "./mail-failures";

export interface ImapTimeouts {
  /** Milliseconds for DNS, TCP and TLS together. */
  connectionTimeout: number;
  /** Milliseconds to wait for the server's greeting. */
  greetingTimeout: number;
  /** Milliseconds of silence before the connection is given up. */
  socketTimeout: number;
}

// The connection test runs while the artist waits for an answer.
const CHECK_TIMEOUTS: ImapTimeouts = {
  connectionTimeout: 8_000,
  greetingTimeout: 8_000,
  socketTimeout: 8_000,
};

/**
 * Logs in to the IMAP server and logs out again, reading nothing. Reply
 * detection (a later step) uses the same settings.
 */
export async function checkImapConnection(
  server: MailServerSettings,
  timeouts: ImapTimeouts = CHECK_TIMEOUTS,
): Promise<ConnectionCheck> {
  const client = clientFor(server, timeouts, { verifyOnly: true });
  // Failures also reject connect(); an `error` event with no listener would
  // crash the process instead.
  client.on("error", () => undefined);
  try {
    await client.connect();
    return "ok";
  } catch (error) {
    client.close();
    return connectionFailureOf(error);
  }
}

function clientFor(
  server: MailServerSettings,
  timeouts: ImapTimeouts,
  options: { verifyOnly: boolean },
): ImapFlow {
  return new ImapFlow({
    host: server.host,
    port: server.port,
    secure: server.security === "tls",
    // Undefined would fall back to cleartext when the server offers no
    // STARTTLS; "starttls" must mean the password never travels unencrypted.
    doSTARTTLS: server.security === "tls" ? undefined : server.security === "starttls",
    tls: { minVersion: "TLSv1.2" },
    auth: { user: server.username, pass: server.password },
    verifyOnly: options.verifyOnly,
    disableAutoIdle: true,
    // ImapFlow's default logger writes protocol details, mailbox names included.
    logger: false,
    emitLogs: false,
    ...timeouts,
  });
}

// Reply detection runs in the worker, with nobody waiting on it.
const SYNC_TIMEOUTS: ImapTimeouts = {
  connectionTimeout: 15_000,
  greetingTimeout: 15_000,
  socketTimeout: 60_000,
};

/**
 * The headers reply and bounce detection need from one email. Nothing else
 * is read, and none of it is stored or logged.
 */
export interface IncomingHeaders extends BounceHeaders {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  date: Date | null;
  /** The mailbox answered by itself, such as an out-of-office message. */
  automatic: boolean;
}

/** An open, read-only view of the account's inbox for reply detection. */
export interface ReplyMailbox {
  readonly uidValidity: number;
  /** The UID the next email to arrive will get. */
  readonly uidNext: number;
  /** The newest emails after the plan's start, oldest first, at most `REPLY_BATCH_SIZE`. */
  headers(plan: SyncPlan): Promise<IncomingHeaders[]>;
  /** The plain-text part of one email, decoded to UTF-8; null without one. */
  text(uid: number): Promise<string | null>;
  /** The start of one email's raw source, for reading a bounce report; null when gone. */
  source(uid: number): Promise<string | null>;
  close(): Promise<void>;
}

export type OpenMailboxResult =
  { ok: true; mailbox: ReplyMailbox } | { ok: false; failure: ConnectionFailureCode };

// Only the start of a reply becomes the preview, so the rest is never fetched.
const TEXT_MAX_BYTES = 64 * 1024;
// A bounce report's status and returned headers come before the returned
// message's body, which may be long; the reader copes with a cut message.
const SOURCE_MAX_BYTES = 128 * 1024;

/** Opens the mailbox read-only: reply detection never changes flags or moves mail. */
export async function openReplyMailbox(
  server: MailServerSettings,
  mailboxPath = "INBOX",
  timeouts: ImapTimeouts = SYNC_TIMEOUTS,
): Promise<OpenMailboxResult> {
  const client = clientFor(server, timeouts, { verifyOnly: false });
  client.on("error", () => undefined);
  try {
    await client.connect();
    const opened = await client.mailboxOpen(mailboxPath, { readOnly: true });
    return {
      ok: true,
      mailbox: new ImapReplyMailbox(client, Number(opened.uidValidity), opened.uidNext),
    };
  } catch (error) {
    client.close();
    return { ok: false, failure: connectionFailureOf(error) };
  }
}

class ImapReplyMailbox implements ReplyMailbox {
  constructor(
    private readonly client: ImapFlow,
    readonly uidValidity: number,
    readonly uidNext: number,
  ) {}

  async headers(plan: SyncPlan): Promise<IncomingHeaders[]> {
    let uids: number[];
    if (plan.kind === "since") {
      const found = await this.client.search({ since: plan.since }, { uid: true });
      uids = found || [];
    } else {
      const found = await this.client.search({ uid: `${plan.uid + 1}:*` }, { uid: true });
      // `N:*` always matches the newest email, even when its UID is below N.
      uids = (found || []).filter((uid) => uid > plan.uid);
    }
    const batch = uids.sort((a, b) => a - b).slice(0, REPLY_BATCH_SIZE);
    if (batch.length === 0) return [];
    const rows: IncomingHeaders[] = [];
    for await (const message of this.client.fetch(
      batch.join(","),
      {
        uid: true,
        envelope: true,
        headers: ["references", "content-type", "x-failed-recipients", ...AUTOMATIC_ANSWER_HEADERS],
      },
      { uid: true },
    )) {
      rows.push(headersOf(message));
    }
    return rows.sort((a, b) => a.uid - b.uid);
  }

  async text(uid: number): Promise<string | null> {
    const message = await this.client.fetchOne(
      String(uid),
      { uid: true, bodyStructure: true },
      { uid: true },
    );
    if (!message || !message.bodyStructure) return null;
    const part = plainTextPart(message.bodyStructure);
    if (part === null) return null;
    const download = await this.client.download(String(uid), part, {
      uid: true,
      maxBytes: TEXT_MAX_BYTES,
    });
    if (!("content" in download) || !download.content) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of download.content) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8");
  }

  async source(uid: number): Promise<string | null> {
    const message = await this.client.fetchOne(
      String(uid),
      { uid: true, source: { maxLength: SOURCE_MAX_BYTES } },
      { uid: true },
    );
    if (!message || !message.source) return null;
    return message.source.toString("utf8");
  }

  async close(): Promise<void> {
    try {
      await this.client.logout();
    } catch {
      this.client.close();
    }
  }
}

function headersOf(message: FetchMessageObject): IncomingHeaders {
  const fields = parseFields(message.headers?.toString("utf8") ?? "");
  return {
    uid: message.uid,
    messageId: message.envelope?.messageId ?? null,
    inReplyTo: message.envelope?.inReplyTo ?? null,
    references: fields.get("references") || null,
    date: dateOf(message.envelope?.date),
    from: message.envelope?.from?.[0]?.address ?? null,
    subject: message.envelope?.subject ?? null,
    contentType: fields.get("content-type") || null,
    xFailedRecipients: fields.get("x-failed-recipients") || null,
    automatic: isAutomaticAnswer(fields),
  };
}

function dateOf(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The first text/plain part that is not an attachment; "1" for a plain single-part email. */
function plainTextPart(node: MessageStructureObject): string | null {
  if (node.type === "text/plain" && node.disposition !== "attachment") return node.part ?? "1";
  for (const child of node.childNodes ?? []) {
    const found = plainTextPart(child);
    if (found !== null) return found;
  }
  return null;
}
