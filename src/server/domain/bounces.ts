import type { DeliveryFailureCode } from "@/server/channels/types";
import { parseContentType, parseFields, parseMime, walkParts, type MimePart } from "./mime";
import { messageIdsIn } from "./replies";

/**
 * Why an email bounced, in the few categories the artist can act on. The
 * mail server's own text is never stored: it can quote other addresses.
 */
export const BOUNCE_REASONS = ["address_unknown", "mailbox_full", "blocked", "other"] as const;
export type BounceReason = (typeof BOUNCE_REASONS)[number];

/** A hard bounce: the email will not arrive, and trying again will not change that. */
export interface Bounce {
  reason: BounceReason;
  /** The RFC 3463 enhanced status, such as "5.1.1"; null when the server gave none. */
  status: string | null;
}

const ENHANCED_STATUS = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/;

/** The first well-formed enhanced status code in `text`, such as "5.1.1". */
export function enhancedStatusIn(text: string | null | undefined): string | null {
  const match = ENHANCED_STATUS.exec(text ?? "");
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

// Wording mail servers use when there is no decisive status code. Checked in
// this order: an "unknown user" text that also mentions a policy is still an
// unknown user.
const ADDRESS_UNKNOWN =
  /user unknown|unknown user|unknown recipient|no such (user|mailbox|recipient|address)|(does not|doesn'?t|did not) exist|recipient not found|address not found|couldn'?t be found|wasn'?t found|not a valid (recipient|mailbox|address)|invalid (recipient|mailbox|address)|mailbox (not found|unavailable|does not exist)|unrouteable|account (is |has been )?disabled|recipnotfound|recipient address rejected: (user unknown|access denied|undeliverable address)|no mailbox here/i;
const MAILBOX_FULL =
  /mailbox (is )?full|over ?quota|quota exceeded|exceeded (the )?(storage|quota)|insufficient (system )?storage|mailbox size limit|out of storage/i;
const BLOCKED =
  /spam|blocked|block ?list|black ?list|deny ?list|policy|reputation|unsolicited|abuse|dmarc|\bspf\b|\bdkim\b|not authori[sz]ed|content rejected|rejected for security/i;

/**
 * The category of a hard bounce. A decisive status code wins (RFC 3463:
 * X.1.X is the address, X.2.2 a full mailbox, X.7.X security or policy);
 * otherwise the server's wording decides.
 */
export function bounceReasonOf(
  status: string | null | undefined,
  diagnostic: string | null | undefined,
): BounceReason {
  const code = enhancedStatusIn(status);
  if (code) {
    const [, subject, detail] = code.split(".");
    // X.1.7 and X.1.8 are about the sender's address, not the recipient's.
    if (subject === "1" && detail !== "7" && detail !== "8") return "address_unknown";
    if (subject === "2" && detail === "2") return "mailbox_full";
    if (subject === "7") return "blocked";
  }
  const text = diagnostic ?? "";
  if (ADDRESS_UNKNOWN.test(text)) return "address_unknown";
  if (MAILBOX_FULL.test(text)) return "mailbox_full";
  if (BLOCKED.test(text)) return "blocked";
  return "other";
}

/**
 * Permanent refusals that are about the artist's own account, not the
 * recipient: the provider's daily sending quota (Gmail's 5.4.5), protocol
 * and syntax errors (X.5.X) and login problems (5.7.8, 5.7.9, 530, 535).
 */
function isSenderSide(replyCode: number, status: string | null): boolean {
  if (replyCode === 530 || replyCode === 535) return true;
  if (status === null) return false;
  return status === "5.4.5" || status === "5.7.8" || status === "5.7.9" || /^5\.5\./.test(status);
}

/**
 * Whether a permanent SMTP refusal at send time is a bounce. A refused
 * recipient is one; a refused message only when the server named the
 * recipient or a block as the cause (a too-large message is not a bounce).
 * Temporary (4xx) refusals are never bounces: they are tried again.
 */
export function smtpRejectionBounce(input: {
  code: DeliveryFailureCode;
  replyCode?: number;
  enhancedStatus?: string;
  /** The server's reply text; used to classify, never kept. */
  response?: string;
}): Bounce | null {
  const { code, replyCode } = input;
  if (replyCode === undefined || replyCode < 500 || replyCode > 599 || replyCode === 503) {
    return null;
  }
  const status = enhancedStatusIn(input.enhancedStatus) ?? enhancedStatusIn(input.response);
  if (isSenderSide(replyCode, status)) return null;
  const reason = bounceReasonOf(status, input.response);
  if (code === "recipient_refused") return { reason, status };
  if (code === "message_refused" && reason !== "other") return { reason, status };
  return null;
}

/** The headers of an incoming email that tell whether it may be a bounce report. */
export interface BounceHeaders {
  /** The sender's address. */
  from: string | null;
  subject: string | null;
  contentType: string | null;
  xFailedRecipients: string | null;
}

const DAEMON_SENDER = /^(mailer-daemon|postmaster|mail-daemon|mailerdaemon)@/i;
const FAILURE_SUBJECT =
  /^(undeliver(able|ed)|delivery (status notification|failure|has failed|notification)|returned mail|mail delivery (failed|failure|system)|failure notice|non-?delivery|message not delivered|delivery to the following recipient)/i;
const DELAY_SUBJECT = /delay|warning|will retry|still trying/i;

function isDeliveryReport(contentType: string | null): boolean {
  const { type, params } = parseContentType(contentType);
  const reportType = params["report-type"]?.toLowerCase();
  return (
    type === "multipart/report" &&
    (reportType === "delivery-status" || reportType === "global-delivery-status")
  );
}

/**
 * A cheap first look from the headers alone: RFC 3464 reports, mail from the
 * mailer daemon or postmaster, `X-Failed-Recipients`, and the subjects the
 * big providers use (Gmail's "Delivery Status Notification (Failure)",
 * Outlook's "Undeliverable:"). Only these are downloaded and read further.
 */
export function mayBeBounce(headers: BounceHeaders): boolean {
  return (
    isDeliveryReport(headers.contentType) ||
    DAEMON_SENDER.test((headers.from ?? "").trim()) ||
    Boolean(headers.xFailedRecipients?.trim()) ||
    FAILURE_SUBJECT.test((headers.subject ?? "").trim())
  );
}

export type BounceReport =
  /** An ordinary email: replies are matched as usual. */
  | { kind: "not_bounce" }
  /**
   * A delivery report that is not a hard bounce: a delay warning (4.X.X),
   * a success notice, or one too unclear to act on. Neither a bounce nor a
   * reply, so it is left alone.
   */
  | { kind: "ignored"; why: "delayed" | "not_failed" | "unclear" }
  | {
      kind: "hard_bounce";
      bounce: Bounce;
      /** Message-IDs of the email that bounced, most reliable first. */
      originalMessageIds: string[];
      /** The address that failed, when the report names it. */
      finalRecipient: string | null;
    };

const DELIVERY_STATUS_TYPES = new Set([
  "message/delivery-status",
  "message/global-delivery-status",
]);
const RETURNED_HEADER_TYPES = new Set([
  "message/rfc822",
  "message/global",
  "text/rfc822-headers",
  "message/rfc822-headers",
  "message/global-headers",
]);

interface RecipientStatus {
  action: string | null;
  status: string | null;
  diagnostic: string | null;
  recipient: string | null;
}

/** `rfc822; someone@example.com` → `someone@example.com`. */
function addressOf(field: string | undefined): string | null {
  if (!field) return null;
  const value = field.includes(";") ? field.slice(field.indexOf(";") + 1) : field;
  const address = value.trim().replace(/^<|>$/g, "");
  return /^[^\s@<>]+@[^\s@<>]+$/.test(address) ? address : null;
}

/** The per-recipient blocks of a `message/delivery-status` part (RFC 3464 §2). */
function recipientStatuses(part: MimePart): RecipientStatus[] {
  const blocks = part.body.split(/\r?\n[ \t]*\r?\n/).slice(1);
  return blocks.flatMap((block) => {
    const fields = parseFields(block);
    if (!fields.has("action") && !fields.has("status") && !fields.has("final-recipient")) return [];
    return [
      {
        action: fields.get("action")?.toLowerCase() ?? null,
        status: enhancedStatusIn(fields.get("status")),
        diagnostic: fields.get("diagnostic-code") ?? null,
        recipient: addressOf(fields.get("final-recipient") ?? fields.get("original-recipient")),
      },
    ];
  });
}

function isFailure(entry: RecipientStatus): boolean {
  if (entry.action !== null) return entry.action === "failed";
  return entry.status?.startsWith("5.") ?? false;
}

/**
 * The report's own plain text, without the returned email: the artist's
 * promo must not decide why it bounced.
 */
function textOf(part: MimePart): string {
  if (RETURNED_HEADER_TYPES.has(part.type)) return "";
  if (part.parts.length === 0) return part.type === "text/plain" ? part.body : "";
  return part.parts.map(textOf).filter(Boolean).join("\n");
}

/** The Message-IDs that name the bounced email, most reliable first. */
function originalMessageIds(root: MimePart): string[] {
  const ids: string[] = [];
  // The returned header block of the report.
  for (const part of walkParts(root)) {
    if (part === root || !RETURNED_HEADER_TYPES.has(part.type)) continue;
    ids.push(...messageIdsIn(part.parts[0]?.headers.get("message-id")));
  }
  // Gmail and Outlook also thread the report under the original.
  ids.push(...messageIdsIn(root.headers.get("in-reply-to"), root.headers.get("references")));
  // Reports without MIME structure quote the original's header in their text.
  for (const match of textOf(root).matchAll(/^[ \t>]*message-id:[ \t]*(<[^<>\s]+>)/gim)) {
    if (match[1]) ids.push(match[1]);
  }
  return [...new Set(ids)];
}

/**
 * Reads a delivery report and says whether it is a hard bounce, of which
 * email, and why. Standard reports (RFC 3464 `multipart/report` with a
 * `message/delivery-status` part, as Gmail, Outlook and Postfix send) are
 * read field by field. Reports without that part are judged from their
 * sender, subject and text, and count only when they show a 5.X.X failure or
 * clearly say the delivery failed.
 */
export function parseBounce(raw: string): BounceReport {
  const root = parseMime(raw);
  const subject = root.headers.get("subject") ?? null;
  const from = /<([^<>]+)>/.exec(root.headers.get("from") ?? "")?.[1] ?? root.headers.get("from");
  const xFailed = root.headers.get("x-failed-recipients") ?? null;
  if (
    !mayBeBounce({
      from: from ?? null,
      subject,
      contentType: root.headers.get("content-type") ?? null,
      xFailedRecipients: xFailed,
    })
  ) {
    return { kind: "not_bounce" };
  }

  const ids = originalMessageIds(root);
  const text = textOf(root);
  const statuses = [...walkParts(root)]
    .filter((part) => DELIVERY_STATUS_TYPES.has(part.type))
    .flatMap(recipientStatuses);

  if (statuses.length > 0) {
    // LinkTrack sends one recipient per email, so one failure is the bounce.
    const failed = statuses.find(isFailure);
    if (!failed) {
      const delayed = statuses.some(
        (entry) => entry.action === "delayed" || entry.status?.startsWith("4."),
      );
      return { kind: "ignored", why: delayed ? "delayed" : "not_failed" };
    }
    return {
      kind: "hard_bounce",
      bounce: {
        reason: bounceReasonOf(failed.status, `${failed.diagnostic ?? ""}\n${text}`),
        status: failed.status,
      },
      originalMessageIds: ids,
      finalRecipient: failed.recipient ?? addressOf(xFailed ?? undefined),
    };
  }

  // No machine-readable part: the text has to say it.
  const status = enhancedStatusIn(text.match(/\b5\.\d{1,3}\.\d{1,3}\b/)?.[0]);
  const permanentReply = /(^|\s)5\d\d[ -]/m.test(text);
  const temporary = /\b4\.\d{1,3}\.\d{1,3}\b/.test(text) || DELAY_SUBJECT.test(subject ?? "");
  if (status === null && !permanentReply) {
    if (temporary) return { kind: "ignored", why: "delayed" };
    if (!FAILURE_SUBJECT.test(subject ?? "") || DELAY_SUBJECT.test(subject ?? "")) {
      return { kind: "ignored", why: "unclear" };
    }
  }
  return {
    kind: "hard_bounce",
    bounce: { reason: bounceReasonOf(status, text), status },
    originalMessageIds: ids,
    finalRecipient: addressOf(xFailed?.split(",")[0]),
  };
}
