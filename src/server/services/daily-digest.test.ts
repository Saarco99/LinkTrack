import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canClaimDailyDigest,
  claimDailyDigest,
  finishDailyDigest,
  getDailyDigestActivity,
  listDailyDigestRecipients,
} from "@/server/repositories/daily-digest";
import { sendSystemEmail, systemMailEnabled } from "@/server/services/system-mail";
import { sendDailyDigests } from "./daily-digest";

vi.mock("@/server/repositories/daily-digest", () => ({
  canClaimDailyDigest: vi.fn(),
  claimDailyDigest: vi.fn(),
  finishDailyDigest: vi.fn(),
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

const NOW = new Date("2026-12-16T09:00:00Z");
const KEY = { workspaceId: "workspace-1", userId: "user-1", date: "2026-12-15" };

describe("sendDailyDigests", () => {
  beforeEach(() => {
    vi.mocked(listDailyDigestRecipients).mockReset();
    vi.mocked(getDailyDigestActivity).mockReset();
    vi.mocked(claimDailyDigest).mockReset();
    vi.mocked(canClaimDailyDigest).mockReset();
    vi.mocked(canClaimDailyDigest).mockResolvedValue(true);
    vi.mocked(finishDailyDigest).mockReset();
    vi.mocked(sendSystemEmail).mockReset();
    vi.mocked(systemMailEnabled).mockReset();
    vi.mocked(systemMailEnabled).mockReturnValue(true);
    vi.mocked(listDailyDigestRecipients).mockResolvedValue([
      {
        workspaceId: "workspace-1",
        userId: "user-1",
        name: "Nova",
        email: "nova@example.com",
        timeZone: "UTC",
      },
    ]);
    vi.mocked(getDailyDigestActivity).mockResolvedValue({
      opens: 3,
      soundcloud: 0,
      plays: 2,
      feedback: 1,
      replies: 4,
    });
    vi.mocked(claimDailyDigest).mockResolvedValue(true);
  });

  it("does not query or send when the instance mailer is disabled", async () => {
    vi.mocked(systemMailEnabled).mockReturnValue(false);

    await expect(sendDailyDigests(NOW)).resolves.toEqual({
      sent: 0,
      skipped: 0,
      failed: 0,
      retryable: 0,
    });
    expect(listDailyDigestRecipients).not.toHaveBeenCalled();
    expect(sendSystemEmail).not.toHaveBeenCalled();
  });

  it("claims, sends and records the previous day's digest", async () => {
    vi.mocked(sendSystemEmail).mockResolvedValue({ kind: "sent" });

    await expect(sendDailyDigests(NOW)).resolves.toEqual({
      sent: 1,
      skipped: 0,
      failed: 0,
      retryable: 0,
    });
    expect(getDailyDigestActivity).toHaveBeenCalledWith(
      "workspace-1",
      new Date("2026-12-15T00:00:00Z"),
      new Date("2026-12-16T00:00:00Z"),
    );
    expect(claimDailyDigest).toHaveBeenCalledWith(KEY);
    expect(sendSystemEmail).toHaveBeenCalledWith(
      { address: "nova@example.com", name: "Nova" },
      expect.objectContaining({ body: expect.stringContaining("Link opens: 3") }),
      "dailyDigest",
    );
    expect(finishDailyDigest).toHaveBeenCalledWith(KEY, { status: "sent" });
  });

  it("sends to each owner at 9:00 in their own zone, about their own day", async () => {
    const owner = (id: string, timeZone: string) => ({
      workspaceId: `workspace-${id}`,
      userId: `user-${id}`,
      name: "Nova",
      email: `${id}@example.com`,
      timeZone,
    });
    vi.mocked(listDailyDigestRecipients).mockResolvedValue([
      owner("york", "America/New_York"),
      owner("berlin", "Europe/Berlin"),
      owner("angeles", "America/Los_Angeles"),
    ]);
    vi.mocked(canClaimDailyDigest).mockImplementation(
      async ({ workspaceId }) => workspaceId !== "workspace-berlin",
    );
    vi.mocked(sendSystemEmail).mockResolvedValue({ kind: "sent" });

    // 9:00 in New York, 15:00 in Berlin (sent this morning), 6:00 in Los Angeles.
    await expect(sendDailyDigests(new Date("2026-12-16T14:00:00Z"))).resolves.toEqual({
      sent: 1,
      skipped: 1,
      failed: 0,
      retryable: 0,
    });
    expect(getDailyDigestActivity).toHaveBeenCalledExactlyOnceWith(
      "workspace-york",
      new Date("2026-12-15T05:00:00Z"),
      new Date("2026-12-16T05:00:00Z"),
    );
    expect(sendSystemEmail).toHaveBeenCalledOnce();
  });

  it("sends nothing for a digest another run already claimed", async () => {
    vi.mocked(claimDailyDigest).mockResolvedValue(false);

    await expect(sendDailyDigests(NOW)).resolves.toMatchObject({ sent: 0, skipped: 1 });
    expect(sendSystemEmail).not.toHaveBeenCalled();
    expect(finishDailyDigest).not.toHaveBeenCalled();
  });

  it("releases a transient failure for a retry and keeps final ones", async () => {
    vi.mocked(sendSystemEmail).mockResolvedValueOnce({
      kind: "not_sent",
      code: "timeout",
      retryable: true,
    });
    await expect(sendDailyDigests(NOW)).resolves.toMatchObject({ retryable: 1, failed: 0 });
    expect(finishDailyDigest).toHaveBeenLastCalledWith(KEY, {
      status: "failed",
      failureCode: "timeout",
    });

    vi.mocked(sendSystemEmail).mockResolvedValueOnce({
      kind: "not_sent",
      code: "recipient_refused",
      retryable: false,
    });
    await expect(sendDailyDigests(NOW)).resolves.toMatchObject({ retryable: 0, failed: 1 });
    expect(finishDailyDigest).toHaveBeenLastCalledWith(KEY, {
      status: "rejected",
      failureCode: "recipient_refused",
    });

    vi.mocked(sendSystemEmail).mockResolvedValueOnce({ kind: "unknown", code: "connection_lost" });
    await expect(sendDailyDigests(NOW)).resolves.toMatchObject({ retryable: 0, failed: 1 });
    expect(finishDailyDigest).toHaveBeenLastCalledWith(KEY, {
      status: "unknown",
      failureCode: "connection_lost",
    });
  });
});
