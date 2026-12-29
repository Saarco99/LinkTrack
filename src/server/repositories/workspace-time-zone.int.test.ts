import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { auditLog, track } from "@/server/db/schema";
import { followDeviceClock, getWorkspaceTimeZone } from "./workspace-time-zone";

describe("the artist's clock", () => {
  it("follows the device, only for this workspace, and is logged once per change", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("UTC");

    expect(await followDeviceClock(workspaceId, userId, "America/New_York")).toBe(true);
    expect(await followDeviceClock(workspaceId, userId, "America/New_York")).toBe(false);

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

  it("does not move a release day that waits, until the track is out", async () => {
    const now = new Date();
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    const schedule = async (owner: string) => {
      const id = await createTrack(owner);
      await db()
        .update(track)
        .set({ status: "scheduled", releaseDate: "2099-01-15", releaseDaySetAt: now })
        .where(eq(track.id, id));
      return id;
    };
    // Another artist's release holds nothing up.
    await schedule(otherWorkspaceId);
    expect(await followDeviceClock(workspaceId, userId, "Europe/Berlin")).toBe(true);
    const trackId = await schedule(workspaceId);

    expect(await followDeviceClock(workspaceId, userId, "America/New_York")).toBe(false);
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("Europe/Berlin");

    await db()
      .update(track)
      .set({ status: "released", releasedAt: now })
      .where(eq(track.id, trackId));
    expect(await followDeviceClock(workspaceId, userId, "America/New_York")).toBe(true);
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("America/New_York");
  });
});
