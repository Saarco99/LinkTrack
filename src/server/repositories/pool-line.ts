import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { workspace } from "@/server/db/schema";

/** Whether the artist lets their listening pages lead to the track pool after an answer. */
export async function getPoolLine(workspaceId: string): Promise<boolean> {
  const [row] = await db()
    .select({ on: workspace.poolLine })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.on ?? false;
}

export async function setPoolLine(workspaceId: string, on: boolean): Promise<void> {
  await db().update(workspace).set({ poolLine: on }).where(eq(workspace.id, workspaceId));
}
