import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { Bounce } from "@/server/domain/bounces";
import type { DeliveryMode } from "@/server/domain/message-state";

/**
 * Headers a caller may add to an outgoing message. An allowlist, so a caller
 * can never replace From, To or Message-ID. The opt-out headers follow
 * RFC 8058 (one-click unsubscribe).
 */
export const EXTRA_HEADER_NAMES = ["List-Unsubscribe", "List-Unsubscribe-Post"] as const;
export type ExtraHeaderName = (typeof EXTRA_HEADER_NAMES)[number];

/** One approved message for one recipient, exactly as it will be delivered. */
export interface OutgoingMessage {
  /**
   * LinkTrack's `message.id` (a uuid). It is the idempotency key, and the
   * adapter builds the Message-ID header from it, so a retry carries the
   * same Message-ID and replies can be matched to the message.
   */
  messageId: string;
  /** Exactly one recipient: LinkTrack never puts several people on one message. */
  to: { address: string; name?: string };
  subject: string;
  /** Final plain text, with the listening link already in place. */
  body: string;
  /** The same words as HTML with link buttons, only when the artist turned them on. */
  html?: string;
  headers?: Partial<Record<ExtraHeaderName, string>>;
}

/**
 * Why a connection or a delivery attempt failed. A code, never the server's
 * reply text, which can quote the recipient's address. Safe to log and to use
 * as a `message_transition.reason`.
 */
export type DeliveryFailureCode =
  | "host_not_found"
  | "unreachable"
  | "timeout"
  | "tls_error"
  | "auth_failed"
  | "protocol_error"
  | "connection_lost"
  | "sender_refused"
  | "recipient_refused"
  | "message_refused"
  | "invalid_message"
  /** Gmail: Google no longer lets LinkTrack send for this account. */
  | "access_revoked"
  /** Gmail: a sending limit was reached. Not a bounce: the message waits. */
  | "rate_limited"
  | "unexpected";

export interface DeliveryFailure {
  code: DeliveryFailureCode;
  /** The server's reply code, such as 550, when the server answered. */
  replyCode?: number;
  /** The RFC 3463 enhanced status, such as "5.4.5" (Gmail's daily quota). */
  enhancedStatus?: string;
  /**
   * Set when a permanent refusal means the recipient cannot get the email
   * (an unknown address, a full mailbox, a block): a hard bounce.
   */
  bounce?: Bounce;
}

/**
 * The result of one delivery attempt, shaped for the message state machine
 * (`src/server/domain/message-state.ts`):
 *
 * - `sent`: the server accepted the message → `deliver`.
 * - `not_delivered`: the message certainly never reached the server (DNS,
 *   connection, TLS or login failure, or a drop before any of the message
 *   was sent). Safe to send again → `requeue`.
 * - `temporary`: the server refused with a 4xx before accepting the message.
 *   Nothing was delivered; a later attempt may work → `requeue` with a
 *   backoff, or `fail` once the retries run out.
 * - `rejected`: a permanent refusal (5xx) or a message that cannot be sent as
 *   it is → `fail`.
 * - `unknown`: the attempt may or may not have delivered the message (the
 *   connection dropped or timed out after the message started to go out).
 *   Never send again on your own → `fail` with `delivery_unknown`, and the
 *   artist checks the Sent folder. Delivering twice is worse than asking once.
 */
export type SendOutcome =
  | { kind: "sent"; providerMessageId: string }
  | ({ kind: "not_delivered" | "temporary" | "rejected" | "unknown" } & DeliveryFailure);

/**
 * Every channel implements this (CLAUDE.md §4). `mode` must equal
 * `deliveryModeOf(channel)`; adding a channel means adding an adapter, never
 * changing campaign logic.
 */
export interface AutomaticChannelAdapter {
  readonly channel: DeliveryChannel;
  readonly mode: Extract<DeliveryMode, "automatic">;
  /** Delivers one message. Never throws: every failure is a typed outcome. */
  send(message: OutgoingMessage): Promise<SendOutcome>;
}

/**
 * SoundCloud, Trackstack, Instagram and WhatsApp let no app write to someone first, so
 * the artist delivers by hand through the assisted queue (Phase 2).
 */
export interface AssistedChannelAdapter {
  readonly channel: DeliveryChannel;
  readonly mode: Extract<DeliveryMode, "assisted">;
}

export type ChannelAdapter = AutomaticChannelAdapter | AssistedChannelAdapter;
