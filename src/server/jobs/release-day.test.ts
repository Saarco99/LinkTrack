import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { RELEASE_DAY_SCHEDULE, runReleaseDaySweep } from "./release-day";

describe("runReleaseDaySweep", () => {
  it("switches the tracks that are due at this moment", async () => {
    const now = new Date("2026-12-22T23:00:00.000Z");
    const switchDue = vi.fn(async () => 2);
    const tellListeners = vi.fn(async () => {
      // A track that turns out in this run is told about in this run.
      expect(switchDue).toHaveBeenCalledOnce();
      return 7;
    });
    await expect(
      runReleaseDaySweep(
        { trigger: "schedule" },
        { switchDue, tellListeners, now: () => now, logger },
      ),
    ).resolves.toEqual({ trigger: "schedule", switched: 2, told: 7 });
    expect(switchDue).toHaveBeenCalledExactlyOnceWith(now);
  });

  it("runs every five minutes", () => {
    expect(RELEASE_DAY_SCHEDULE).toBe("*/5 * * * *");
  });

  it("rejects malformed job data", async () => {
    await expect(
      runReleaseDaySweep(
        { trigger: "manual" },
        { switchDue: async () => 0, tellListeners: async () => 0, now: () => new Date(), logger },
      ),
    ).rejects.toThrow();
  });
});
