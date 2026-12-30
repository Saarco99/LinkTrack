import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { MAX_PICKS } from "./campaign-recipients";
import {
  approvalListSchema,
  approvalSummary,
  canApprove,
  cancelReason,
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
  stopCode: null,
  alreadyReceived: false,
  tooLong: false,
  outdated: false,
  ...changes,
});

describe("approvalListSchema", () => {
  it("takes a campaign that people were added to three times, as many as fit each time", () => {
    const ids = Array.from({ length: MAX_PICKS * 3 }, () => randomUUID());
    expect(approvalListSchema.safeParse(ids).success).toBe(true);
  });

  it("refuses an empty list and anything that is not an id", () => {
    expect(approvalListSchema.safeParse([]).success).toBe(false);
    expect(approvalListSchema.safeParse(["all"]).success).toBe(false);
    expect(approvalListSchema.safeParse(null).success).toBe(false);
  });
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
    ["a draft that says the track is unreleased when it is out", { outdated: true }, true],
    ["such a message on the send-by-hand list", { state: "awaiting_manual", outdated: true }, true],
    ["a draft that came back for lack of audio", { stopCode: "nothing_to_play" }, true],
    ["a draft that came back for a new address", { stopCode: "address_changed" }, true],
    ["a draft with the code of an earlier attempt", { stopCode: "timeout" }, false],
    ["such an email in the queue", { state: "queued", outdated: true }, true],
    ["any other email in the queue", { state: "queued" }, false],
    ["a failed message", { state: "failed" }, true],
    ["a cancelled message", { state: "cancelled", hasText: false }, false],
    ["a message LinkTrack cancelled", { state: "cancelled", stopCode: "opted_out" }, true],
    [
      "a follow-up that was not needed any more",
      { kind: "follow_up", state: "cancelled", stopCode: "follow_up_not_needed" },
      false,
    ],
    [
      "a message the artist cancelled after a failed attempt",
      { state: "cancelled", stopCode: "timeout" },
      false,
    ],
  ])("%s: %j", (_name, changes, expected) => {
    expect(needsAttention(message(changes))).toBe(expected);
  });
});

describe("cancelReason", () => {
  it.each<[string, Partial<ReviewMessage>, string | null]>([
    ["an opt-out", { state: "cancelled", stopCode: "opted_out" }, "opted_out"],
    ["do not contact", { state: "cancelled", stopCode: "do_not_contact" }, "do_not_contact"],
    ["a merged contact", { state: "cancelled", stopCode: "contact_merged" }, "contact_merged"],
    ["an erased contact", { state: "cancelled", stopCode: "contact_erased" }, "contact_erased"],
    [
      "a blocked address",
      { state: "cancelled", stopCode: "address_opted_out" },
      "address_opted_out",
    ],
    [
      "a follow-up not needed",
      { state: "cancelled", stopCode: "follow_up_not_needed" },
      "follow_up_not_needed",
    ],
    ["the artist's own cancel", { state: "cancelled" }, null],
    ["an earlier failed attempt", { state: "cancelled", stopCode: "timeout" }, null],
    ["a message that is not cancelled", { state: "failed", stopCode: "address_bounced" }, null],
  ])("%s", (_name, changes, expected) => {
    expect(cancelReason(message(changes))).toBe(expected);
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
  ).toEqual({
    total: 3,
    emails: 2,
    byHand: 1,
    byHandChannels: ["trackstack"],
    leftOut: 2,
    alreadyReceived: 1,
  });
});
