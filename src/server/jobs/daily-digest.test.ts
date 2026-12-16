import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { DailyDigestRetryError, runDailyDigest } from "./daily-digest";

describe("runDailyDigest", () => {
  it("passes the current time to the sender and reports its count", async () => {
    const now = new Date("2026-12-16T09:00:00.000Z");
    const send = vi.fn(async () => ({ sent: 2, skipped: 1, failed: 1, retryable: 0 }));
    const logger = createLogger({ level: "debug", write: vi.fn() });

    await expect(
      runDailyDigest({ trigger: "schedule" }, { send, now: () => now, logger }),
    ).resolves.toEqual({ trigger: "schedule", sent: 2, skipped: 1, failed: 1, retryable: 0 });
    expect(send).toHaveBeenCalledWith(now);
  });

  it("fails the run when a digest can be retried, so pg-boss runs it again", async () => {
    const send = vi.fn(async () => ({ sent: 1, skipped: 0, failed: 0, retryable: 2 }));
    const logger = createLogger({ level: "debug", write: vi.fn() });
    const run = runDailyDigest({}, { send, now: () => new Date(), logger });
    await expect(run).rejects.toBeInstanceOf(DailyDigestRetryError);
    await expect(run).rejects.toMatchObject({ retryable: 2 });
  });

  it("rejects malformed scheduled job data", async () => {
    const logger = createLogger({ level: "debug", write: vi.fn() });
    await expect(
      runDailyDigest({ trigger: "manual" }, { send: vi.fn(), now: () => new Date(), logger }),
    ).rejects.toThrow();
  });
});
