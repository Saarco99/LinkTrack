import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDueFollowUpDrafts,
  listWorkspacesWithDueFollowUps,
} from "@/server/repositories/follow-ups";
import { draftDueFollowUps } from "./follow-ups";

vi.mock("@/server/repositories/follow-ups", () => ({
  createDueFollowUpDrafts: vi.fn(),
  listWorkspacesWithDueFollowUps: vi.fn(),
}));

const now = new Date("2026-12-16T09:00:00Z");
const run = (created: number) => ({
  created,
  skipped: { not_contactable: 0, render_failed: 0 },
});

describe("draftDueFollowUps", () => {
  beforeEach(() => {
    vi.mocked(listWorkspacesWithDueFollowUps).mockReset();
    vi.mocked(createDueFollowUpDrafts).mockReset();
  });

  it("keeps drafting for other workspaces when one fails", async () => {
    vi.mocked(listWorkspacesWithDueFollowUps).mockResolvedValue(["first", "broken", "last"]);
    vi.mocked(createDueFollowUpDrafts).mockImplementation(async (workspaceId) => {
      if (workspaceId === "broken") throw new Error("database unavailable");
      return run(2);
    });

    await expect(draftDueFollowUps(now)).resolves.toBe(4);
    expect(createDueFollowUpDrafts).toHaveBeenCalledTimes(3);
  });

  it("drafts with the translated default text, never sending anything", async () => {
    vi.mocked(listWorkspacesWithDueFollowUps).mockResolvedValue(["only"]);
    vi.mocked(createDueFollowUpDrafts).mockResolvedValue(run(1));

    await draftDueFollowUps(now);
    expect(createDueFollowUpDrafts).toHaveBeenCalledWith("only", {
      bodyTemplate: expect.stringContaining("{{listen_link}}"),
      subjectPrefix: "Re: ",
      now,
    });
  });
});
