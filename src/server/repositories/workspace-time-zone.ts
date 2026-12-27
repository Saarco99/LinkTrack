import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { auditLog, workspace } from "@/server/db/schema";
import {
  answerCovers,
  tracksPutOutByZone,
  UNCHOSEN_TIME_ZONE,
  type TimeZoneAnswer,
} from "@/server/domain/artist-time-zone";
import { listReleaseCandidates, type ReleaseCandidate } from "./release-day";

/** The artist's time zone, which the dates they see go by. */
export async function getWorkspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.timeZone ?? UNCHOSEN_TIME_ZONE;
}

export type SaveTimeZoneResult =
  | { kind: "saved" }
  | { kind: "not_found" }
  /** Nothing is saved: these tracks would come out, and the artist was not asked. */
  | { kind: "confirm"; tracks: ReleaseCandidate[] };

/**
 * Release days set ahead and the daily digest follow the new zone from their
 * next run. Follow-up dates already picked keep the moment they were set to.
 * A track whose day has begun in the new zone would come out within minutes,
 * so that needs the artist's answer first.
 */
export async function saveWorkspaceTimeZone(
  workspaceId: string,
  actorUserId: string,
  timeZone: string,
  answer: TimeZoneAnswer | null = null,
  now: Date = new Date(),
): Promise<SaveTimeZoneResult> {
  return db().transaction(async (tx): Promise<SaveTimeZoneResult> => {
    const [row] = await tx
      .select({ current: workspace.timezone })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!row) return { kind: "not_found" };
    const putOut = tracksPutOutByZone(
      await listReleaseCandidates(now, workspaceId, tx),
      { current: row.current, next: timeZone },
      now,
    );
    if (!answerCovers(answer, timeZone, putOut)) return { kind: "confirm", tracks: putOut };
    await tx.update(workspace).set({ timezone: timeZone }).where(eq(workspace.id, workspaceId));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "workspace.time_zone_updated",
      entity: "workspace",
      entityId: workspaceId,
    });
    return { kind: "saved" };
  });
}
