import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { runDailyDigest } from "./daily-digest";

describe("runDailyDigest", () => {
  it("passes the current time to the sender and reports its count", async () => {
    const now = new Date("2026-12-16T09:00:00.000Z");
    const send = vi.fn(async () => ({ sent: 2, failed: 1 }));
    const logger = createLogger({ level: "debug", write: vi.fn() });

    await expect(
      runDailyDigest({ trigger: "schedule" }, { send, now: () => now, logger }),
    ).resolves.toEqual({ trigger: "schedule", sent: 2, failed: 1 });
    expect(send).toHaveBeenCalledWith(now);
  });

  it("rejects malformed scheduled job data", async () => {
    const logger = createLogger({ level: "debug", write: vi.fn() });
    await expect(
      runDailyDigest({ trigger: "manual" }, { send: vi.fn(), now: () => new Date(), logger }),
    ).rejects.toThrow();
  });
});
