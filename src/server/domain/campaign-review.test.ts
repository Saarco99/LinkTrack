import { describe, expect, it } from "vitest";
import {
  approvalSummary,
  canApprove,
  inApproveAll,
  needsAttention,
  type ReviewMessage,
} from "./campaign-review";

const message = (changes: Partial<ReviewMessage> = {}): ReviewMessage => ({
  kind: "initial",
  channel: "email",
  state: "draft",
  subject: "Night Drive",
  toAddress: "mara@example.com",
  hasText: true,
  notContactable: false,
  addressBlocked: false,
  addressBounced: false,
  bounced: false,
  stopReason: false,
  alreadyReceived: false,
  tooLong: false,
  ...changes,
});

describe("canApprove", () => {
  it("takes a finished draft", () => {
    expect(canApprove(message())).toBe(true);
  });

  it.each<[string, Partial<ReviewMessage>]>([
    ["a missing value", { hasText: false }],
    ["an opt-out", { notContactable: true }],
    ["an address of someone who opted out", { addressBlocked: true }],
    ["an address that does not exist", { addressBounced: true }],
    ["no subject", { subject: null }],
    ["no address", { toAddress: null }],
    ["an earlier approval", { state: "queued" }],
  ])("refuses %s", (_reason, changes) => {
    expect(canApprove(message(changes))).toBe(false);
  });

  it("only warns about an Instagram message that is too long", () => {
    expect(canApprove(message({ channel: "instagram", subject: null, tooLong: true }))).toBe(true);
  });

  it("needs no subject or email address outside email", () => {
    const direct = { channel: "soundcloud", subject: null, toAddress: null } as const;
    expect(canApprove(message(direct))).toBe(true);
  });
});

it("leaves follow-ups out of approve all", () => {
  expect(canApprove(message({ kind: "follow_up" }))).toBe(true);
  expect(inApproveAll(message({ kind: "follow_up" }))).toBe(false);
});

describe("needsAttention", () => {
  it.each<[string, Partial<ReviewMessage>, boolean]>([
    ["a finished draft", {}, false],
    ["a draft with a missing value", { hasText: false }, true],
    ["a draft to someone who got it before", { alreadyReceived: true }, true],
    [
      "an Instagram draft longer than Instagram takes",
      { channel: "instagram", tooLong: true },
      true,
    ],
    [
      "an approved message to someone who opted out",
      { state: "approved", notContactable: true },
      true,
    ],
    [
      "a sent message to someone who got it before",
      { state: "sent", alreadyReceived: true },
      false,
    ],
    ["a sent message whose reader opted out later", { state: "sent", notContactable: true }, false],
    ["an email that came back", { state: "sent", bounced: true }, true],
    ["a failed message", { state: "failed" }, true],
    ["a cancelled message", { state: "cancelled", hasText: false }, false],
    ["a message LinkTrack cancelled", { state: "cancelled", stopReason: true }, true],
  ])("%s: %j", (_name, changes, expected) => {
    expect(needsAttention(message(changes))).toBe(expected);
  });
});

it("says what approving all will do", () => {
  expect(
    approvalSummary([
      message(),
      message({ alreadyReceived: true }),
      message({ channel: "trackstack", subject: null }),
      message({ hasText: false }),
      message({ kind: "follow_up" }),
      message({ state: "sent" }),
    ]),
  ).toEqual({ total: 3, emails: 2, byHand: 1, leftOut: 2, alreadyReceived: 1 });
});
