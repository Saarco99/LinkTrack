import "server-only";
import { and, eq, isNotNull, sql, type SQLWrapper } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user, workspaceMember } from "@/server/db/schema";

export interface PlatformAccess {
  platformRole: string | null;
  twoFactorEnabled: boolean;
  suspended: boolean;
}

/** Read fresh on every call, so a role, 2FA or suspension change applies on the next request. */
export async function getPlatformAccess(userId: string): Promise<PlatformAccess | null> {
  const [row] = await db()
    .select({
      platformRole: user.platformRole,
      twoFactorEnabled: user.twoFactorEnabled,
      suspendedAt: user.suspendedAt,
    })
    .from(user)
    .where(eq(user.id, userId));
  if (!row) return null;
  return {
    platformRole: row.platformRole,
    twoFactorEnabled: row.twoFactorEnabled === true,
    suspended: row.suspendedAt !== null,
  };
}

type Executor = Pick<ReturnType<typeof db>, "select">;

/** A subquery condition: the workspace has an owner whose account is suspended. */
export function workspaceSuspendedCondition(workspaceId: SQLWrapper | string) {
  return sql`exists (
    select 1 from ${workspaceMember}
    inner join ${user} on ${user.id} = ${workspaceMember.userId}
    where ${workspaceMember.workspaceId} = ${workspaceId}
      and ${workspaceMember.role} = 'owner'
      and ${user.suspendedAt} is not null
  )`;
}

export async function isWorkspaceSuspended(
  workspaceId: string,
  executor: Executor = db(),
): Promise<boolean> {
  const [row] = await executor
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.role, "owner"),
        isNotNull(user.suspendedAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}
