import { z } from "zod";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { ASSISTED_CHANNELS, type AssistedChannel } from "./assisted-queue";
import { ADDRESS_CHANGED, NOTHING_TO_PLAY, type MessageState } from "./message-state";
import { MAX_SEND_DELAY_MINUTES, SEND_DELAY_STEP_MINUTES } from "./send-delay";

/**
 * Why LinkTrack cancelled a message, saved as its `error_code`. Any other
 * code on a cancelled message is left from an attempt before the artist
 * cancelled it, so it is not the reason.
 */
const CANCEL_REASONS = [
  "opted_out",
  "do_not_contact",
  "contact_erased",
  "contact_merged",
  "address_opted_out",
  "address_do_not_contact",
  "address_bounced",
  "follow_up_not_needed",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/**
 * Messages approved in one go. A guard against an altered request, far above
 * real campaigns: up to 1,500 messages are added at once, and more can follow.
 */
export const MAX_APPROVALS = 10_000;

/** Messages the artist was shown, as the review page sends them. */
export const approvalListSchema = z.array(z.uuid()).min(1).max(MAX_APPROVALS);

/** The messages the artist approves, each with the print of the words the page showed. */
export const shownListSchema = z
  .array(z.object({ messageId: z.uuid(), words: z.string().max(100) }))
  .min(1)
  .max(MAX_APPROVALS);

/** "Send later": minutes between the approval and the sending; null takes the delay off. */
export const sendDelaySchema = z
  .int()
  .min(SEND_DELAY_STEP_MINUTES)
  .max(MAX_SEND_DELAY_MINUTES)
  .multipleOf(SEND_DELAY_STEP_MINUTES)
  .nullable();

/** What the review step needs to know about one message. */
export interface ReviewMessage {
  kind: "initial" | "follow_up";
  channel: DeliveryChannel;
  state: MessageState;
  subject: string | null;
  toAddress: string | null;
  /** False when a value is missing, so there is nothing to deliver yet. */
  hasText: boolean;
  notContactable: boolean;
  /** The address on the message belongs to someone who must not be written to. */
  addressBlocked: boolean;
  addressBounced: boolean;
  /** An email that came back. */
  bounced: boolean;
  /** The saved `error_code`: why the message, or an earlier attempt, did not go out. */
  stopCode: string | null;
  alreadyReceived: boolean;
  /** Longer than the channel takes in one message (Instagram): a warning, never a block. */
  tooLong: boolean;
  /** The track is out by now, and the message may still say that it is not. */
  outdated: boolean;
}

/** The message can be approved as it is. */
export function canApprove(message: ReviewMessage): boolean {
  return (
    message.state === "draft" &&
    message.hasText &&
    !message.notContactable &&
    !message.addressBlocked &&
    !message.addressBounced &&
    (message.channel !== "email" || (message.subject !== null && message.toAddress !== null))
  );
}

/**
 * "Approve all" takes it. Follow-ups are approved one by one: each goes to
 * someone who has not answered yet, so the artist decides on each.
 */
export function inApproveAll(message: ReviewMessage): boolean {
  return message.kind === "initial" && canApprove(message);
}

/** What to save on a message the last opt-out check stopped. */
export function notContactableCode(check: {
  reason: "opted_out" | "do_not_contact" | "contact_erased" | "contact_merged" | "not_found";
  addressBlock?: "address_opted_out" | "address_do_not_contact";
}): CancelReason | null {
  if (check.addressBlock) return check.addressBlock;
  return check.reason === "not_found" ? null : check.reason;
}

/** Why LinkTrack cancelled the message; null when the artist did, or nothing was saved. */
export function cancelReason(
  message: Pick<ReviewMessage, "state" | "stopCode">,
): CancelReason | null {
  if (message.state !== "cancelled") return null;
  return CANCEL_REASONS.find((reason) => reason === message.stopCode) ?? null;
}

/** The closed row shows a warning: something is wrong, or worth a look before approving. */
export function needsAttention(message: ReviewMessage): boolean {
  if (message.state === "draft") {
    return (
      !canApprove(message) ||
      message.alreadyReceived ||
      message.tooLong ||
      message.outdated ||
      // It was approved once: the artist has to see that it did not go out.
      message.stopCode === NOTHING_TO_PLAY ||
      message.stopCode === ADDRESS_CHANGED
    );
  }
  if (message.state === "approved") return message.notContactable || message.outdated;
  if (message.state === "queued" || message.state === "awaiting_manual") return message.outdated;
  if (message.state === "cancelled") {
    // A follow-up nobody needs any more is often good news: they listened or replied.
    const reason = cancelReason(message);
    return reason !== null && reason !== "follow_up_not_needed";
  }
  return message.state === "failed" || message.bounced;
}

export interface ApprovalSummary {
  total: number;
  /** Go out by themselves, one at a time. */
  emails: number;
  /** Wait for the artist to send them by hand. */
  byHand: number;
  /** The channels of those, in the usual order. */
  byHandChannels: AssistedChannel[];
  /** Drafts that stay behind because they cannot be approved yet. */
  leftOut: number;
  /** Of `total`, how many go to someone who already got this track or release. */
  alreadyReceived: number;
}

/** What "Approve all" is about to do, for the question before it. */
export function approvalSummary(messages: readonly ReviewMessage[]): ApprovalSummary {
  const ready = messages.filter(inApproveAll);
  const emails = ready.filter((message) => message.channel === "email").length;
  return {
    total: ready.length,
    emails,
    byHand: ready.length - emails,
    byHandChannels: ASSISTED_CHANNELS.filter((channel) =>
      ready.some((message) => message.channel === channel),
    ),
    leftOut: messages.filter((message) => message.state === "draft" && !inApproveAll(message))
      .length,
    alreadyReceived: ready.filter((message) => message.alreadyReceived).length,
  };
}
