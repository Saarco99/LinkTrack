import type { DeliveryFailureCode, SendOutcome } from "@/server/channels/types";
import type { Bounce } from "./bounces";

/** Attempts per message, the first one included, before it fails for good. */
export const MAX_SEND_ATTEMPTS = 5;

/**
 * A message still `sending` after this long belongs to an attempt that died
 * (a crash, a deploy). SMTP timeouts are far shorter, so a live attempt is
 * never caught by it.
 */
export const STUCK_SENDING_MS = 15 * 60 * 1000;

const RETRY_BASE_MS = 60 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;

/**
 * Gmail's sending limits are per day and "can persist for hours" (Google's
 * error guide, checked 2026-12-20), so a limit waits at least this long.
 */
export const RATE_LIMIT_WAIT_MS = 60 * 60 * 1000;

/** The wait before the next attempt: 1, 2, 4, 8 … minutes, at most an hour. */
export function retryDelayMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** exponent);
}

/**
 * Failures only the artist can fix in the email settings (a changed
 * password, a wrong server). Sending from the account pauses until the
 * settings are saved again or pass a test, instead of failing every queued
 * message one by one.
 */
const ARTIST_FIXES: ReadonlySet<DeliveryFailureCode> = new Set([
  "auth_failed",
  "host_not_found",
  "tls_error",
  "sender_refused",
  "access_revoked",
]);

export function needsArtistAttention(code: DeliveryFailureCode): boolean {
  return ARTIST_FIXES.has(code);
}

export type AttemptResolution =
  | { event: "deliver"; providerMessageId: string }
  | { event: "requeue"; code: DeliveryFailureCode; retryAt: Date; pauseAccount: boolean }
  | {
      event: "fail";
      code: DeliveryFailureCode | "delivery_unknown";
      pauseAccount: boolean;
      /** The server refused the recipient for good: recorded as a bounce too. */
      bounce?: Bounce;
    };

/**
 * What one delivery attempt means for the message (ADR-0003 §4). `attempts`
 * counts this attempt. Only an attempt that certainly never reached the
 * server is tried again; an uncertain one fails, so nobody gets the same
 * promo twice.
 */
export function resolveAttempt(
  outcome: SendOutcome,
  attempts: number,
  now: Date,
): AttemptResolution {
  switch (outcome.kind) {
    case "sent":
      return { event: "deliver", providerMessageId: outcome.providerMessageId };
    case "unknown":
      return { event: "fail", code: "delivery_unknown", pauseAccount: false };
    case "rejected":
      return {
        event: "fail",
        code: outcome.code,
        pauseAccount: needsArtistAttention(outcome.code),
        ...(outcome.bounce ? { bounce: outcome.bounce } : {}),
      };
    case "not_delivered":
    case "temporary": {
      const pauseAccount = needsArtistAttention(outcome.code);
      if (attempts >= MAX_SEND_ATTEMPTS) {
        return { event: "fail", code: outcome.code, pauseAccount };
      }
      return {
        event: "requeue",
        code: outcome.code,
        retryAt: new Date(
          now.getTime() +
            Math.max(
              retryDelayMs(attempts),
              outcome.code === "rate_limited" ? RATE_LIMIT_WAIT_MS : 0,
            ),
        ),
        pauseAccount,
      };
    }
  }
}
