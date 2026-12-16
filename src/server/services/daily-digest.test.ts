import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDailyDigestActivity,
  listDailyDigestRecipients,
} from "@/server/repositories/daily-digest";
import { sendSystemEmail, systemMailEnabled } from "@/server/services/system-mail";
import { sendDailyDigests } from "./daily-digest";

vi.mock("@/server/repositories/daily-digest", () => ({
  getDailyDigestActivity: vi.fn(),
  listDailyDigestRecipients: vi.fn(),
}));

vi.mock("@/server/services/system-mail", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/system-mail")>();
  return {
    ...actual,
    sendSystemEmail: vi.fn(),
    systemMailEnabled: vi.fn(),
  };
});

describe("sendDailyDigests", () => {
  beforeEach(() => {
    vi.mocked(listDailyDigestRecipients).mockReset();
    vi.mocked(getDailyDigestActivity).mockReset();
    vi.mocked(sendSystemEmail).mockReset();
    vi.mocked(systemMailEnabled).mockReset();
  });

  it("does not query or send when the instance mailer is disabled", async () => {
    vi.mocked(systemMailEnabled).mockReturnValue(false);

    await expect(sendDailyDigests(new Date("2026-12-16T09:00:00Z"))).resolves.toEqual({
      sent: 0,
      failed: 0,
    });
    expect(listDailyDigestRecipients).not.toHaveBeenCalled();
    expect(sendSystemEmail).not.toHaveBeenCalled();
  });

  it("sends aggregate activity for the previous UTC day to opted-in owners", async () => {
    vi.mocked(systemMailEnabled).mockReturnValue(true);
    vi.mocked(listDailyDigestRecipients).mockResolvedValue([
      { workspaceId: "workspace-1", name: "Nova", email: "nova@example.com" },
    ]);
    vi.mocked(getDailyDigestActivity).mockResolvedValue({
      opens: 3,
      plays: 2,
      feedback: 1,
      replies: 4,
    });
    vi.mocked(sendSystemEmail).mockResolvedValue(true);

    await expect(sendDailyDigests(new Date("2026-12-16T09:00:00Z"))).resolves.toEqual({
      sent: 1,
      failed: 0,
    });
    expect(getDailyDigestActivity).toHaveBeenCalledWith(
      "workspace-1",
      new Date("2026-12-15T00:00:00Z"),
      new Date("2026-12-16T00:00:00Z"),
    );
    expect(sendSystemEmail).toHaveBeenCalledWith(
      { address: "nova@example.com", name: "Nova" },
      expect.objectContaining({ body: expect.stringContaining("Link opens: 3") }),
      "dailyDigest",
    );
  });
});
