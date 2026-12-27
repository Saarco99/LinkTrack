import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { auditLog, workspace } from "@/server/db/schema";
import { UNCHOSEN_TIME_ZONE } from "@/server/domain/artist-time-zone";

/** The artist's time zone, which the dates they see go by. */
export async function getWorkspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.timeZone ?? UNCHOSEN_TIME_ZONE;
}

/**
 * Release days set ahead and the daily digest follow the new zone from their
 * next run. Follow-up dates already picked keep the moment they were set to.
 */
export async function saveWorkspaceTimeZone(
  workspaceId: string,
  actorUserId: string,
  timeZone: string,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [updated] = await tx
      .update(workspace)
      .set({ timezone: timeZone })
      .where(eq(workspace.id, workspaceId))
      .returning({ id: workspace.id });
    if (!updated) return false;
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
