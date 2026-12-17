import { describe, expect, it } from "vitest";
import { classifySendFailure, connectionFailureOf, type SmtpPhase } from "./mail-failures";

// Shaped like the errors Nodemailer's SMTP connection builds (`_formatError`):
// its own code, the socket's code in `originalCode`, the command in flight and
// the server's reply.
function smtpError(fields: {
  code: string;
  command: string;
  originalCode?: string;
  response?: string;
}) {
  const error = Object.assign(new Error("smtp failure"), fields);
  const replyCode = Number(/^\d{3}/.exec(fields.response ?? "")?.[0]);
  return Number.isNaN(replyCode) ? error : Object.assign(error, { responseCode: replyCode });
}

const refused = smtpError({
  code: "ESOCKET",
  command: "CONN",
  originalCode: "ECONNREFUSED",
});
const dropped = smtpError({ code: "ECONNECTION", command: "CONN" });
const idleTimeout = Object.assign(smtpError({ code: "ETIMEDOUT", command: "CONN" }), {
  timeoutType: "SOCKET_TIMEOUT",
});

describe("connectionFailureOf", () => {
  it.each([
    [
      "DNS failure",
      smtpError({ code: "EDNS", command: "CONN", originalCode: "ENOTFOUND" }),
      "host_not_found",
    ],
    ["refused connection", refused, "unreachable"],
    [
      "no route to host",
      smtpError({ code: "ESOCKET", command: "CONN", originalCode: "EHOSTUNREACH" }),
      "unreachable",
    ],
    ["connect timeout", smtpError({ code: "ETIMEDOUT", command: "CONN" }), "timeout"],
    ["STARTTLS failure", smtpError({ code: "ETLS", command: "STARTTLS" }), "tls_error"],
    [
      "TLS to a plain port",
      smtpError({ code: "ESOCKET", command: "CONN", originalCode: "ERR_SSL_WRONG_VERSION_NUMBER" }),
      "tls_error",
    ],
    [
      "self-signed certificate",
      smtpError({ code: "ESOCKET", command: "CONN", originalCode: "DEPTH_ZERO_SELF_SIGNED_CERT" }),
      "tls_error",
    ],
    [
      "expired certificate",
      smtpError({ code: "ESOCKET", command: "CONN", originalCode: "CERT_HAS_EXPIRED" }),
      "tls_error",
    ],
    [
      "wrong password",
      smtpError({ code: "EAUTH", command: "AUTH PLAIN", response: "535 5.7.8 Bad credentials" }),
      "auth_failed",
    ],
    ["missing credentials", smtpError({ code: "EAUTH", command: "API" }), "auth_failed"],
    ["not an SMTP server", smtpError({ code: "EPROTOCOL", command: "CONN" }), "protocol_error"],
    ["dropped connection", dropped, "connection_lost"],
    [
      "reset connection",
      smtpError({ code: "ESOCKET", command: "CONN", originalCode: "ECONNRESET" }),
      "connection_lost",
    ],
  ])("reads a Nodemailer %s", (_name, error, expected) => {
    expect(connectionFailureOf(error)).toBe(expected);
  });

  it.each([
    [
      "failed login",
      Object.assign(new Error("Command failed"), { authenticationFailed: true }),
      "auth_failed",
    ],
    [
      "failed TLS upgrade",
      Object.assign(new Error("TLS"), { tlsFailed: true, code: "ECONNRESET" }),
      "tls_error",
    ],
    [
      "refused connection",
      Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
      "unreachable",
    ],
    ["unknown host", Object.assign(new Error("dns"), { code: "ENOTFOUND" }), "host_not_found"],
    [
      "greeting timeout",
      Object.assign(new Error("timeout"), { code: "GREETING_TIMEOUT" }),
      "timeout",
    ],
    [
      "parser failure",
      Object.assign(new Error("parse"), { code: "ParserError11" }),
      "protocol_error",
    ],
    [
      "closed connection",
      Object.assign(new Error("closed"), { code: "NoConnection" }),
      "connection_lost",
    ],
  ])("reads an ImapFlow %s", (_name, error, expected) => {
    expect(connectionFailureOf(error)).toBe(expected);
  });

  it("falls back to unexpected for anything else", () => {
    expect(connectionFailureOf(new Error("boom"))).toBe("unexpected");
    expect(connectionFailureOf("a string")).toBe("unexpected");
    expect(connectionFailureOf(null)).toBe("unexpected");
  });
});

describe("classifySendFailure", () => {
  it("never delivered: any failure while connecting or logging in", () => {
    const loginFailure = smtpError({
      code: "EAUTH",
      command: "AUTH PLAIN",
      response: "535 5.7.8 Bad credentials",
    });
    expect(classifySendFailure("connect", refused)).toEqual({
      kind: "not_delivered",
      code: "unreachable",
    });
    expect(classifySendFailure("connect", idleTimeout)).toEqual({
      kind: "not_delivered",
      code: "timeout",
    });
    expect(classifySendFailure("login", loginFailure)).toEqual({
      kind: "not_delivered",
      code: "auth_failed",
    });
    expect(classifySendFailure("login", dropped)).toEqual({
      kind: "not_delivered",
      code: "connection_lost",
    });
  });

  it("never delivered: a drop or timeout before the message started to go out", () => {
    expect(classifySendFailure("envelope", dropped)).toEqual({
      kind: "not_delivered",
      code: "connection_lost",
    });
    expect(classifySendFailure("envelope", idleTimeout)).toEqual({
      kind: "not_delivered",
      code: "timeout",
    });
  });

  it("unknown: a drop or timeout once the message started to go out", () => {
    expect(classifySendFailure("content", dropped)).toEqual({
      kind: "unknown",
      code: "connection_lost",
    });
    expect(classifySendFailure("content", idleTimeout)).toEqual({
      kind: "unknown",
      code: "timeout",
    });
    expect(classifySendFailure("content", new Error("boom"))).toEqual({
      kind: "unknown",
      code: "unexpected",
    });
  });

  it("temporary: a 4xx reply before the server took the message", () => {
    const greylisted = smtpError({
      code: "EENVELOPE",
      command: "RCPT TO",
      response: "451 4.7.1 Greylisted, try again later",
    });
    expect(classifySendFailure("envelope", greylisted)).toEqual({
      kind: "temporary",
      code: "recipient_refused",
      replyCode: 451,
      enhancedStatus: "4.7.1",
    });
    // A 4xx answer to the end of the data still means "not accepted".
    const busy = smtpError({ code: "EMESSAGE", command: "DATA", response: "452 Try later" });
    expect(classifySendFailure("content", busy)).toEqual({
      kind: "temporary",
      code: "message_refused",
      replyCode: 452,
    });
  });

  it("temporary: 503 is a command-sequence error, not a verdict on the message", () => {
    const badSequence = smtpError({
      code: "EENVELOPE",
      command: "DATA",
      response: "503 5.5.1 Bad sequence of commands",
    });
    expect(classifySendFailure("envelope", badSequence)).toMatchObject({ kind: "temporary" });
  });

  it("temporary: a server that announces it is closing (421)", () => {
    const closing = smtpError({
      code: "ECONNECTION",
      command: "CONN",
      response: "421 4.4.2 Connection timed out",
    });
    expect(classifySendFailure("content", closing)).toEqual({
      kind: "temporary",
      code: "connection_lost",
      replyCode: 421,
      enhancedStatus: "4.4.2",
    });
  });

  it.each<[string, SmtpPhase, string, string, string]>([
    ["sender", "envelope", "MAIL FROM", "550-5.4.5 Daily sending quota exceeded", "sender_refused"],
    [
      "recipient",
      "envelope",
      "RCPT TO",
      "550 5.1.1 <avery@example.com> unknown user",
      "recipient_refused",
    ],
    ["message", "content", "DATA", "554 5.7.1 Message rejected as spam", "message_refused"],
  ])("rejected: a 5xx refusal of the %s", (_name, phase, command, response, code) => {
    const outcome = classifySendFailure(phase, smtpError({ code: "EENVELOPE", command, response }));
    expect(outcome).toMatchObject({ kind: "rejected", code });
    // The reply text can quote the recipient's address: only codes come back.
    expect(JSON.stringify(outcome)).not.toContain("example.com");
  });

  it("marks a permanently refused recipient as a bounce, with a plain reason", () => {
    const unknown = smtpError({
      code: "EENVELOPE",
      command: "RCPT TO",
      response: "550 5.1.1 <avery@example.com> unknown user",
    });
    expect(classifySendFailure("envelope", unknown)).toEqual({
      kind: "rejected",
      code: "recipient_refused",
      replyCode: 550,
      enhancedStatus: "5.1.1",
      bounce: { reason: "address_unknown", status: "5.1.1" },
    });
    const spam = smtpError({
      code: "EMESSAGE",
      command: "DATA",
      response: "554 5.7.1 Message rejected as spam",
    });
    expect(classifySendFailure("content", spam)).toMatchObject({
      bounce: { reason: "blocked", status: "5.7.1" },
    });
  });

  it("never marks a temporary refusal or the artist's own quota as a bounce", () => {
    const full = smtpError({
      code: "EENVELOPE",
      command: "RCPT TO",
      response: "452 4.2.2 Mailbox full",
    });
    expect(classifySendFailure("envelope", full)).not.toHaveProperty("bounce");
    const quota = smtpError({
      code: "EENVELOPE",
      command: "RCPT TO",
      response: "550 5.4.5 Daily user sending limit exceeded",
    });
    expect(classifySendFailure("envelope", quota)).not.toHaveProperty("bounce");
  });

  it("keeps the enhanced status that tells a quota apart from other refusals", () => {
    const quota = smtpError({
      code: "EENVELOPE",
      command: "MAIL FROM",
      response: "550-5.4.5 Daily sending quota exceeded",
    });
    expect(classifySendFailure("envelope", quota)).toEqual({
      kind: "rejected",
      code: "sender_refused",
      replyCode: 550,
      enhancedStatus: "5.4.5",
    });
  });

  it("rejected: an envelope or message Nodemailer refuses before sending it", () => {
    const invalidRecipient = smtpError({ code: "EENVELOPE", command: "API" });
    const tooLarge = smtpError({ code: "EMESSAGE", command: "MAIL FROM" });
    expect(classifySendFailure("envelope", invalidRecipient)).toEqual({
      kind: "rejected",
      code: "invalid_message",
    });
    expect(classifySendFailure("envelope", tooLarge)).toEqual({
      kind: "rejected",
      code: "invalid_message",
    });
  });
});
