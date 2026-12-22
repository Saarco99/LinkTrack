import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { workspace } from "@/server/db/schema";

/** Whether the artist asked for link buttons in emails; the plan is checked where it is used. */
export async function getEmailButtons(workspaceId: string): Promise<boolean> {
  const [row] = await db()
    .select({ on: workspace.emailButtons })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.on ?? false;
}

export async function setEmailButtons(workspaceId: string, on: boolean): Promise<void> {
  await db().update(workspace).set({ emailButtons: on }).where(eq(workspace.id, workspaceId));
}
