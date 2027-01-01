import "server-only";
import { sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { poolBlock, user, workspaceMember } from "@/server/db/schema";

/** The account behind the workspace in this column is suspended, or may not use the pool. */
export const ownerShutOutOf = (workspaceId: PgColumn) => sql<boolean>`exists (
  select 1 from ${workspaceMember} join ${user} on ${user.id} = ${workspaceMember.userId}
  where ${workspaceMember.workspaceId} = ${workspaceId}
    and ${workspaceMember.role} = 'owner'
    and (${user.suspendedAt} is not null
      or exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})))`;
