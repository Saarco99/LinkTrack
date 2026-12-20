import { describe, expect, it } from "vitest";
import { MAX_SEND_ATTEMPTS, needsArtistAttention, resolveAttempt, retryDelayMs } from "./sending";

const now = new Date("2026-12-16T10:00:00Z");

describe("retryDelayMs", () => {
  it("doubles from one minute and stops at an hour", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(retryDelayMs(10)).toBe(60 * 60 * 1000);
    expect(retryDelayMs(0)).toBe(60_000);
  });
});

describe("resolveAttempt", () => {
  it("delivers a sent message with the provider id", () => {
    expect(resolveAttempt({ kind: "sent", providerMessageId: "<a@b>" }, 1, now)).toEqual({
      event: "deliver",
      providerMessageId: "<a@b>",
    });
  });

  it("never retries an attempt that may have delivered", () => {
    expect(resolveAttempt({ kind: "unknown", code: "connection_lost" }, 1, now)).toEqual({
      event: "fail",
      code: "delivery_unknown",
      pauseAccount: false,
    });
  });

  it("fails a permanent refusal at once", () => {
    expect(resolveAttempt({ kind: "rejected", code: "recipient_refused" }, 1, now)).toEqual({
      event: "fail",
      code: "recipient_refused",
      pauseAccount: false,
    });
  });

  it("carries a bounce along with the failure", () => {
    const bounce = { reason: "address_unknown", status: "5.1.1" } as const;
    expect(resolveAttempt({ kind: "rejected", code: "recipient_refused", bounce }, 1, now)).toEqual(
      { event: "fail", code: "recipient_refused", pauseAccount: false, bounce },
    );
  });

  it("requeues a temporary failure with a backoff", () => {
    const result = resolveAttempt({ kind: "temporary", code: "message_refused" }, 2, now);
    expect(result).toEqual({
      event: "requeue",
      code: "message_refused",
      retryAt: new Date(now.getTime() + 120_000),
      pauseAccount: false,
    });
  });

  it("pauses the account when the login is refused", () => {
    const result = resolveAttempt({ kind: "not_delivered", code: "auth_failed" }, 1, now);
    expect(result).toMatchObject({ event: "requeue", pauseAccount: true });
  });

  it("fails after the last attempt", () => {
    const result = resolveAttempt(
      { kind: "not_delivered", code: "unreachable" },
      MAX_SEND_ATTEMPTS,
      now,
    );
    expect(result).toEqual({ event: "fail", code: "unreachable", pauseAccount: false });
  });

  it("waits at least an hour after a Gmail sending limit, without pausing the account", () => {
    const result = resolveAttempt({ kind: "temporary", code: "rate_limited" }, 1, now);
    expect(result).toEqual({
      event: "requeue",
      code: "rate_limited",
      retryAt: new Date(now.getTime() + 60 * 60 * 1000),
      pauseAccount: false,
    });
  });
});

describe("needsArtistAttention", () => {
  it("is true only for problems in the settings", () => {
    expect(needsArtistAttention("auth_failed")).toBe(true);
    expect(needsArtistAttention("sender_refused")).toBe(true);
    expect(needsArtistAttention("access_revoked")).toBe(true);
    expect(needsArtistAttention("rate_limited")).toBe(false);
    expect(needsArtistAttention("timeout")).toBe(false);
    expect(needsArtistAttention("recipient_refused")).toBe(false);
  });
});
