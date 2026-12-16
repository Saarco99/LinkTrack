import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { runFollowUpDraftSweep } from "./follow-ups";

describe("runFollowUpDraftSweep", () => {
  it("creates due drafts on the schedule without approving or sending them", async () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const createDrafts = vi.fn(async () => 3);
    await expect(
      runFollowUpDraftSweep({ trigger: "schedule" }, { createDrafts, now: () => now, logger }),
    ).resolves.toEqual({ trigger: "schedule", created: 3 });
    expect(createDrafts).toHaveBeenCalledExactlyOnceWith(now);
  });

  it("rejects malformed job data", async () => {
    await expect(
      runFollowUpDraftSweep(
        { trigger: "manual" },
        {
          createDrafts: async () => 0,
          now: () => new Date(),
          logger,
        },
      ),
    ).rejects.toThrow();
  });
});
