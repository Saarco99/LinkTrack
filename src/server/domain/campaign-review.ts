import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { MessageState } from "./message-state";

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
  /** LinkTrack saved why the message did not go out. */
  stopReason: boolean;
  alreadyReceived: boolean;
  /** Longer than the channel takes in one message (Instagram): a warning, never a block. */
  tooLong: boolean;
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

/** The closed row shows a warning: something is wrong, or worth a look before approving. */
export function needsAttention(message: ReviewMessage): boolean {
  if (message.state === "draft") {
    return !canApprove(message) || message.alreadyReceived || message.tooLong;
  }
  if (message.state === "approved") return message.notContactable;
  // Cancelled by LinkTrack, not by the artist: say why.
  if (message.state === "cancelled") return message.stopReason;
  return message.state === "failed" || message.bounced;
}

export interface ApprovalSummary {
  total: number;
  /** Go out by themselves, one at a time. */
  emails: number;
  /** Wait for the artist to send them by hand. */
  byHand: number;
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
    leftOut: messages.filter((message) => message.state === "draft" && !inApproveAll(message))
      .length,
    alreadyReceived: ready.filter((message) => message.alreadyReceived).length,
  };
}
