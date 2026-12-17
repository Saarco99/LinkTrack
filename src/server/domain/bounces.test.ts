import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bounceReasonOf,
  enhancedStatusIn,
  mayBeBounce,
  parseBounce,
  smtpRejectionBounce,
} from "./bounces";

// Fictional reports modelled on what Gmail, Outlook (Exchange Online),
// Postfix, sendmail-style relays and qmail send. example.com only.
const fixture = (name: string) =>
  readFileSync(new URL(`./bounce-fixtures/${name}.eml`, import.meta.url), "utf8");

describe("parseBounce", () => {
  it("reads Gmail's report: unknown address, matched by the returned message", () => {
    expect(parseBounce(fixture("gmail-no-such-user"))).toEqual({
      kind: "hard_bounce",
      bounce: { reason: "address_unknown", status: "5.1.1" },
      originalMessageIds: ["<0b8f5a6e-2c1d-4e5f-9a7b-1c2d3e4f5a6b@example.com>"],
      finalRecipient: "mara.vossberg@example.com",
    });
  });

  it("reads Gmail's report with CRLF line ends too", () => {
    const report = parseBounce(fixture("gmail-no-such-user").replace(/\n/g, "\r\n"));
    expect(report).toMatchObject({
      kind: "hard_bounce",
      bounce: { reason: "address_unknown", status: "5.1.1" },
      finalRecipient: "mara.vossberg@example.com",
    });
  });

  it("reads Outlook's Undeliverable report with returned headers only", () => {
    expect(parseBounce(fixture("outlook-recipient-not-found"))).toEqual({
      kind: "hard_bounce",
      bounce: { reason: "address_unknown", status: "5.1.10" },
      originalMessageIds: ["<7d2e9c41-8a3b-4f5c-b6d7-e8f9a0b1c2d3@example.com>"],
      finalRecipient: "kai.berndt@example.com",
    });
  });

  it("reads Postfix's report: the status code beats the wording", () => {
    // The text says "Recipient address rejected", the status says mailbox full.
    expect(parseBounce(fixture("postfix-mailbox-full"))).toEqual({
      kind: "hard_bounce",
      bounce: { reason: "mailbox_full", status: "5.2.2" },
      originalMessageIds: ["<5f1e2d3c-4b5a-4968-8776-655443322110@example.com>"],
      finalRecipient: "lena.okafor@example.com",
    });
  });

  it("reads a generic RFC 3464 report with a base64 status part", () => {
    expect(parseBounce(fixture("rfc3464-blocked"))).toEqual({
      kind: "hard_bounce",
      bounce: { reason: "blocked", status: "5.7.1" },
      originalMessageIds: ["<9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d@example.com>"],
      finalRecipient: "juno.reyes@example.com",
    });
  });

  it("reads a report without MIME structure from its text", () => {
    expect(parseBounce(fixture("qmail-failure-notice"))).toEqual({
      kind: "hard_bounce",
      bounce: { reason: "address_unknown", status: "5.1.1" },
      originalMessageIds: ["<3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f@example.com>"],
      finalRecipient: null,
    });
  });

  it("ignores a delay warning", () => {
    expect(parseBounce(fixture("delayed"))).toEqual({ kind: "ignored", why: "delayed" });
  });

  it("ignores a successful delivery report", () => {
    expect(parseBounce(fixture("positive-dsn"))).toEqual({ kind: "ignored", why: "not_failed" });
  });

  it("does not take an out-of-office answer for a bounce", () => {
    expect(parseBounce(fixture("out-of-office"))).toEqual({ kind: "not_bounce" });
  });

  it("does not take a reply that names its original for a bounce", () => {
    const reply = [
      "From: Mara Vossberg <mara.vossberg@example.com>",
      "Subject: Re: Night Drive (unreleased) for you",
      "In-Reply-To: <0b8f5a6e-2c1d-4e5f-9a7b-1c2d3e4f5a6b@example.com>",
      "",
      "Love it. 550 plays next week!",
    ].join("\r\n");
    expect(parseBounce(reply)).toEqual({ kind: "not_bounce" });
  });

  it("still reads a report cut short by the download limit", () => {
    const full = fixture("postfix-mailbox-full");
    const cut = full.slice(0, full.indexOf("Content-Description: Undelivered Message Headers"));
    expect(parseBounce(cut)).toMatchObject({
      kind: "hard_bounce",
      bounce: { reason: "mailbox_full", status: "5.2.2" },
      originalMessageIds: [],
      finalRecipient: "lena.okafor@example.com",
    });
  });

  it("does not let the quoted promo decide the reason", () => {
    // The returned message of this fixture says "user unknown"; the report
    // itself has no decisive status, so only its own text counts.
    const report = fixture("rfc3464-blocked")
      .replace(/Content-Transfer-Encoding: base64\n\n[\s\S]*?\n\n--=_dsn/, "\n--=_dsn")
      .replace("550 5.7.1 Message rejected as spam by content filter", "550 rejected");
    expect(parseBounce(report)).toMatchObject({
      kind: "hard_bounce",
      bounce: { reason: "other", status: null },
    });
  });

  it("treats a failure subject without codes as a bounce, and a delay subject as not", () => {
    const base = ["From: MAILER-DAEMON@mx.example.com", "To: nova.lights@example.com"];
    const failed = [...base, "Subject: Undeliverable mail", "", "Could not deliver."].join("\n");
    const delay = [...base, "Subject: Warning: could not send message for past 4 hours", "", "."];
    expect(parseBounce(failed)).toMatchObject({ kind: "hard_bounce" });
    expect(parseBounce(delay.join("\n"))).toEqual({ kind: "ignored", why: "delayed" });
  });
});

describe("mayBeBounce", () => {
  const none = { from: null, subject: null, contentType: null, xFailedRecipients: null };

  it("spots RFC 3464 reports, daemon senders, failed-recipient headers and subjects", () => {
    expect(
      mayBeBounce({
        ...none,
        contentType: 'multipart/report; report-type="delivery-status"; boundary=x',
      }),
    ).toBe(true);
    expect(mayBeBounce({ ...none, from: "MAILER-DAEMON@mx.example.com" })).toBe(true);
    expect(mayBeBounce({ ...none, from: "postmaster@example.com" })).toBe(true);
    expect(mayBeBounce({ ...none, xFailedRecipients: "kai@example.com" })).toBe(true);
    expect(mayBeBounce({ ...none, subject: "Delivery Status Notification (Failure)" })).toBe(true);
    expect(mayBeBounce({ ...none, subject: "Undeliverable: Night Drive" })).toBe(true);
  });

  it("leaves ordinary mail and other reports alone", () => {
    expect(mayBeBounce({ ...none, from: "mara@example.com", subject: "Re: Night Drive" })).toBe(
      false,
    );
    expect(
      mayBeBounce({
        ...none,
        contentType: "multipart/report; report-type=disposition-notification",
      }),
    ).toBe(false);
  });
});

describe("bounceReasonOf", () => {
  it.each([
    ["5.1.1", null, "address_unknown"],
    ["5.1.10", null, "address_unknown"],
    ["5.2.2", null, "mailbox_full"],
    ["5.7.1", "user unknown", "blocked"],
    ["5.1.8", "sender address rejected", "other"],
    ["5.4.1", "Recipient address rejected: Access denied", "address_unknown"],
    ["5.0.0", "mailbox is full", "mailbox_full"],
    [null, "listed on a blocklist", "blocked"],
    [null, "something else went wrong", "other"],
  ] as const)("%s / %s → %s", (status, diagnostic, reason) => {
    expect(bounceReasonOf(status, diagnostic)).toBe(reason);
  });
});

describe("smtpRejectionBounce", () => {
  it("counts a permanently refused recipient as a bounce", () => {
    expect(
      smtpRejectionBounce({
        code: "recipient_refused",
        replyCode: 550,
        enhancedStatus: "5.1.1",
        response: "550 5.1.1 <kai@example.com>: user unknown",
      }),
    ).toEqual({ reason: "address_unknown", status: "5.1.1" });
    expect(smtpRejectionBounce({ code: "recipient_refused", replyCode: 550 })).toEqual({
      reason: "other",
      status: null,
    });
  });

  it("never counts a temporary refusal", () => {
    expect(
      smtpRejectionBounce({ code: "recipient_refused", replyCode: 450, enhancedStatus: "4.2.2" }),
    ).toBeNull();
    expect(smtpRejectionBounce({ code: "recipient_refused", replyCode: 503 })).toBeNull();
  });

  it("counts a refused message only when the server blamed the recipient or a block", () => {
    expect(
      smtpRejectionBounce({
        code: "message_refused",
        replyCode: 550,
        enhancedStatus: "5.7.1",
        response: "550 5.7.1 Message likely unsolicited",
      }),
    ).toEqual({ reason: "blocked", status: "5.7.1" });
    expect(
      smtpRejectionBounce({
        code: "message_refused",
        replyCode: 552,
        enhancedStatus: "5.3.4",
        response: "552 5.3.4 Message too big",
      }),
    ).toBeNull();
  });

  it("leaves problems with the artist's own account out", () => {
    expect(
      smtpRejectionBounce({
        code: "recipient_refused",
        replyCode: 550,
        enhancedStatus: "5.4.5",
        response: "550 5.4.5 Daily user sending quota exceeded",
      }),
    ).toBeNull();
    expect(smtpRejectionBounce({ code: "sender_refused", replyCode: 550 })).toBeNull();
    expect(smtpRejectionBounce({ code: "auth_failed", replyCode: 535 })).toBeNull();
  });
});

describe("enhancedStatusIn", () => {
  it("finds the first well-formed code", () => {
    expect(enhancedStatusIn("smtp; 550 5.1.1 no")).toBe("5.1.1");
    expect(enhancedStatusIn("no code")).toBeNull();
  });
});
