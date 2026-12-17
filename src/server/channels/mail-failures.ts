import { smtpRejectionBounce } from "@/server/domain/bounces";
import type { DeliveryFailureCode, SendOutcome } from "./types";

/** Codes a connection test can report, for SMTP and IMAP alike. */
export type ConnectionFailureCode = Extract<
  DeliveryFailureCode,
  | "host_not_found"
  | "unreachable"
  | "timeout"
  | "tls_error"
  | "auth_failed"
  | "protocol_error"
  | "connection_lost"
  | "unexpected"
>;
export type ConnectionCheck = "ok" | ConnectionFailureCode;

/**
 * How far an SMTP attempt got. `content` starts when the first byte of the
 * message is read for sending, after the server answered DATA with 354.
 * Before that the server cannot hold the message, so a failure is safe to
 * retry; from then on it may have the whole message.
 */
export type SmtpPhase = "connect" | "login" | "envelope" | "content";

export type SendFailureOutcome = Exclude<SendOutcome, { kind: "sent" }>;

/**
 * The fields Nodemailer (`NodemailerError`) and ImapFlow (`ImapFlowError`) put
 * on their errors. Read defensively: anything else may be thrown too.
 */
interface ErrorFields {
  code?: string;
  originalCode?: string;
  command?: string;
  responseCode?: number;
  response?: string;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
}

function fieldsOf(error: unknown): ErrorFields {
  if (typeof error !== "object" || error === null) return {};
  const raw = error as Record<string, unknown>;
  const text = (key: string) => (typeof raw[key] === "string" ? raw[key] : undefined);
  return {
    code: text("code"),
    originalCode: text("originalCode"),
    command: text("command"),
    responseCode: typeof raw.responseCode === "number" ? raw.responseCode : undefined,
    response: text("response"),
    authenticationFailed: raw.authenticationFailed === true,
    tlsFailed: raw.tlsFailed === true,
  };
}

// Codes that name the step that failed. Nodemailer sets them and keeps the
// socket's own code in `originalCode`; ImapFlow sets its timeout codes.
const STEP_CODES: Readonly<Record<string, ConnectionFailureCode>> = {
  EDNS: "host_not_found",
  ETIMEDOUT: "timeout",
  ETLS: "tls_error",
  EAUTH: "auth_failed",
  ENOAUTH: "auth_failed",
  EPROTOCOL: "protocol_error",
  CONNECT_TIMEOUT: "timeout",
  GREETING_TIMEOUT: "timeout",
  UPGRADE_TIMEOUT: "timeout",
  ETIMEOUT: "timeout",
};

// Codes from Node's socket, DNS and TLS layers.
const SOCKET_CODES: Readonly<Record<string, ConnectionFailureCode>> = {
  ENOTFOUND: "host_not_found",
  EAI_AGAIN: "host_not_found",
  EAI_FAIL: "host_not_found",
  ENODATA: "host_not_found",
  ECONNREFUSED: "unreachable",
  EHOSTUNREACH: "unreachable",
  ENETUNREACH: "unreachable",
  EHOSTDOWN: "unreachable",
  ENETDOWN: "unreachable",
  EADDRNOTAVAIL: "unreachable",
  ECONNRESET: "connection_lost",
  EPIPE: "connection_lost",
  EPROTO: "tls_error",
};
const TLS_CODE =
  /^(ERR_SSL_|ERR_TLS_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_(GET|VERIFY|DECRYPT)_)/;

// What is left once the specific codes are ruled out.
const GENERIC_CODES: Readonly<Record<string, ConnectionFailureCode>> = {
  ECONNECTION: "connection_lost",
  ESOCKET: "connection_lost",
  EConnectionClosed: "connection_lost",
  NoConnection: "connection_lost",
  ClosedAfterConnectText: "connection_lost",
  ClosedAfterConnectTLS: "tls_error",
  InvalidResponse: "protocol_error",
  UnexpectedTag: "protocol_error",
  MissingTag: "protocol_error",
};

function socketCategory(code: string | undefined): ConnectionFailureCode | undefined {
  if (code === undefined) return undefined;
  return SOCKET_CODES[code] ?? (TLS_CODE.test(code) ? "tls_error" : undefined);
}

/** Why a connection or login failed, for SMTP (Nodemailer) and IMAP (ImapFlow). */
export function connectionFailureOf(error: unknown): ConnectionFailureCode {
  const fields = fieldsOf(error);
  if (fields.authenticationFailed) return "auth_failed";
  if (fields.tlsFailed) return "tls_error";
  const code = fields.code;
  return (
    (code === undefined ? undefined : STEP_CODES[code]) ??
    socketCategory(fields.originalCode) ??
    socketCategory(code) ??
    (code === undefined ? undefined : GENERIC_CODES[code]) ??
    (code?.startsWith("ParserError") ? "protocol_error" : undefined) ??
    "unexpected"
  );
}

const REFUSAL_CODES: Readonly<Record<string, DeliveryFailureCode>> = {
  "MAIL FROM": "sender_refused",
  "RCPT TO": "recipient_refused",
  DATA: "message_refused",
};

const ENHANCED_STATUS = /^\d{3}[ -]([245]\.\d{1,3}\.\d{1,3})\b/;

/** The server's answer as codes only: the reply text can quote addresses. */
function replyOf(fields: ErrorFields): { replyCode: number; enhancedStatus?: string } | null {
  const replyCode = fields.responseCode;
  if (replyCode === undefined || replyCode < 400 || replyCode > 599) return null;
  const enhancedStatus = fields.response ? ENHANCED_STATUS.exec(fields.response)?.[1] : undefined;
  return enhancedStatus === undefined ? { replyCode } : { replyCode, enhancedStatus };
}

/**
 * Sorts a failed SMTP attempt for the message state machine (see
 * `SendOutcome`). `phase` is how far the attempt got when it failed.
 */
export function classifySendFailure(phase: SmtpPhase, error: unknown): SendFailureOutcome {
  // Nothing of the message has left before the envelope.
  if (phase === "connect" || phase === "login") {
    return { kind: "not_delivered", code: connectionFailureOf(error) };
  }

  const fields = fieldsOf(error);
  const reply = replyOf(fields);
  if (reply) {
    // A 4xx or 5xx reply, even to the end of the data, means the server did
    // not take the message (RFC 5321 §4.2). 503 is a bad command sequence,
    // not a verdict on the message, so it is worth another try.
    const kind = reply.replyCode >= 500 && reply.replyCode !== 503 ? "rejected" : "temporary";
    const code =
      (fields.command === undefined ? undefined : REFUSAL_CODES[fields.command]) ??
      connectionFailureOf(error);
    // The reply text helps sort the bounce, and is dropped right after.
    const bounce =
      kind === "rejected"
        ? smtpRejectionBounce({ code, ...reply, response: fields.response })
        : null;
    return { kind, code, ...reply, ...(bounce ? { bounce } : {}) };
  }

  // Nodemailer refused the envelope or message itself, before sending any of
  // it: an invalid address, or a message over the server's size limit.
  if (phase === "envelope" && (fields.code === "EENVELOPE" || fields.code === "EMESSAGE")) {
    return { kind: "rejected", code: "invalid_message" };
  }

  // A drop or timeout without a reply. Once the message started to go out,
  // the server may have accepted it before the connection broke.
  return {
    kind: phase === "content" ? "unknown" : "not_delivered",
    code: connectionFailureOf(error),
  };
}
