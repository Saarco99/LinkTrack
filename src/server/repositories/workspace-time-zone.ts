import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { auditLog, track, workspace } from "@/server/db/schema";
import { followsDevice, UNKNOWN_TIME_ZONE } from "@/server/domain/artist-time-zone";

/** The zone of the artist's clock, which release days, follow-ups, digests and dates go by. */
export async function getWorkspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.timeZone ?? UNKNOWN_TIME_ZONE;
}

/**
 * Sets the artist's clock to the device they use, unless that would move a
 * release (`followsDevice`). Follow-up dates already picked keep the moment
 * they were set to. Returns whether it changed.
 */
export async function followDeviceClock(
  workspaceId: string,
  actorUserId: string,
  device: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({ current: workspace.timezone })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!row || row.current === device) return false;
    const waiting = await tx
      .select({
        status: track.status,
        releaseDate: track.releaseDate,
        releaseDaySetAt: track.releaseDaySetAt,
        releasedAt: track.releasedAt,
      })
      .from(track)
      .where(
        and(
          eq(track.workspaceId, workspaceId),
          isNotNull(track.releaseDaySetAt),
          isNull(track.releasedAt),
          eq(track.status, "scheduled"),
          isNull(track.archivedAt),
          eq(track.isSample, false),
        ),
      );
    if (!followsDevice({ current: row.current, device, waiting, now })) return false;
    await tx.update(workspace).set({ timezone: device }).where(eq(workspace.id, workspaceId));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "workspace.time_zone_updated",
      entity: "workspace",
      entityId: workspaceId,
    });
    return true;
  });
}
