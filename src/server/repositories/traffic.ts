import "server-only";
import { desc, eq, gte, sql, sum } from "drizzle-orm";
import { db } from "@/server/db/client";
import { workspace, workspaceTrafficDaily } from "@/server/db/schema";

const utcDay = (moment: Date) => moment.toISOString().slice(0, 10);

export async function addServedBytes(workspaceId: string, bytes: number, day: Date): Promise<void> {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  await db()
    .insert(workspaceTrafficDaily)
    .values({ workspaceId, day: utcDay(day), bytesServed: bytes })
    .onConflictDoUpdate({
      target: [workspaceTrafficDaily.workspaceId, workspaceTrafficDaily.day],
      set: { bytesServed: sql`${workspaceTrafficDaily.bytesServed} + excluded.bytes_served` },
    });
}

export async function servedBytesFor(workspaceId: string, since: Date): Promise<number> {
  const [row] = await db()
    .select({ bytes: sum(workspaceTrafficDaily.bytesServed).mapWith(Number) })
    .from(workspaceTrafficDaily)
    .where(
      sql`${workspaceTrafficDaily.workspaceId} = ${workspaceId} and ${workspaceTrafficDaily.day} >= ${utcDay(since)}`,
    );
  return row?.bytes ?? 0;
}

export interface ServedBytes {
  total: number;
  top: { workspaceId: string; workspaceName: string; bytes: number }[];
}

/** Every workspace's total since the day of `since`, and the five biggest. */
export async function servedBytesSince(since: Date): Promise<ServedBytes> {
  const bytes = sum(workspaceTrafficDaily.bytesServed).mapWith(Number);
  const rows = await db()
    .select({ workspaceId: workspace.id, workspaceName: workspace.name, bytes })
    .from(workspaceTrafficDaily)
    .innerJoin(workspace, eq(workspace.id, workspaceTrafficDaily.workspaceId))
    .where(gte(workspaceTrafficDaily.day, utcDay(since)))
    .groupBy(workspace.id, workspace.name)
    .orderBy(desc(bytes));
  return {
    total: rows.reduce((total, row) => total + row.bytes, 0),
    top: rows.slice(0, 5),
  };
}
