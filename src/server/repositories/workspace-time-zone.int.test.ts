import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { auditLog, track } from "@/server/db/schema";
import { getWorkspaceTimeZone, saveWorkspaceTimeZone } from "./workspace-time-zone";

describe("the artist's time zone", () => {
  it("starts as UTC and changes only for the workspace that saved it", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("UTC");

    expect(await saveWorkspaceTimeZone(workspaceId, userId, "America/New_York")).toEqual({
      kind: "saved",
    });

    expect(await getWorkspaceTimeZone(workspaceId)).toBe("America/New_York");
    expect(await getWorkspaceTimeZone(otherWorkspaceId)).toBe("UTC");
    const logged = await db()
      .select({ actorUserId: auditLog.actorUserId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "workspace.time_zone_updated"),
        ),
      );
    expect(logged).toEqual([{ actorUserId: userId }]);
  });

  it("asks before a change that puts a track out, and saves only that change", async () => {
    // 22 December in UTC, 23 December in Tokyo and Auckland.
    const now = new Date("2026-12-22T18:00:00Z");
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    const schedule = async (owner: string, releaseDate: string) => {
      const id = await createTrack(owner);
      await db()
        .update(track)
        .set({ status: "scheduled", releaseDate, releaseDaySetAt: now })
        .where(eq(track.id, id));
      return id;
    };
    const tomorrow = await schedule(workspaceId, "2026-12-23");
    await schedule(workspaceId, "2026-12-24");
    await schedule(otherWorkspaceId, "2026-12-23");
    const save = (timeZone: string, answer: { timeZone: string; trackIds: string[] } | null) =>
      saveWorkspaceTimeZone(workspaceId, userId, timeZone, answer, now);
    const question = {
      kind: "confirm",
      tracks: [expect.objectContaining({ trackId: tomorrow, title: "Night Drive" })],
    };

    expect(await save("Asia/Tokyo", null)).toEqual(question);
    // A yes about another zone, or about other tracks, is no answer to this one.
    const yes = { timeZone: "Asia/Tokyo", trackIds: [tomorrow] };
    expect(await save("Pacific/Auckland", yes)).toEqual(question);
    expect(await save("Asia/Tokyo", { ...yes, trackIds: [] })).toEqual(question);
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("UTC");

    expect(await save("Asia/Tokyo", yes)).toEqual({ kind: "saved" });
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("Asia/Tokyo");
  });
});
