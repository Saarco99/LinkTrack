import "server-only";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  auditLog,
  feedback,
  listenEvent,
  reply,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import type { DailyDigestActivity } from "@/server/domain/daily-digest";

export interface DailyDigestRecipient {
  workspaceId: string;
  name: string;
  email: string;
}

export async function getDailyDigestPreference(workspaceId: string): Promise<boolean | null> {
  const [row] = await db()
    .select({ enabled: workspace.dailyDigestEnabled })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);
  return row?.enabled ?? null;
}

export async function saveDailyDigestPreference(
  workspaceId: string,
  actorUserId: string,
  enabled: boolean,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [updated] = await tx
      .update(workspace)
      .set({ dailyDigestEnabled: enabled })
      .where(eq(workspace.id, workspaceId))
      .returning({ id: workspace.id });
    if (!updated) return false;
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "workspace.daily_digest_updated",
      entity: "workspace",
      entityId: workspaceId,
    });
    return true;
  });
}

/** Enabled workspace owners only; never returns artist SMTP credentials. */
export async function listDailyDigestRecipients(): Promise<DailyDigestRecipient[]> {
  return db()
    .select({
      workspaceId: workspace.id,
      name: user.name,
      email: user.email,
    })
    .from(workspace)
    .innerJoin(
      workspaceMember,
      and(eq(workspaceMember.workspaceId, workspace.id), eq(workspaceMember.role, "owner")),
    )
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(eq(workspace.dailyDigestEnabled, true))
    .orderBy(asc(workspace.createdAt), asc(workspaceMember.createdAt));
}

/** Counts first-party activity only within the requested UTC window and workspace. */
export async function getDailyDigestActivity(
  workspaceId: string,
  start: Date,
  end: Date,
): Promise<DailyDigestActivity> {
  const database = db();
  const [opens, plays, feedbackCount, replies] = await Promise.all([
    database.$count(
      listenEvent,
      and(
        eq(listenEvent.workspaceId, workspaceId),
        eq(listenEvent.type, "page_view"),
        gte(listenEvent.createdAt, start),
        lt(listenEvent.createdAt, end),
      ),
    ),
    database.$count(
      listenEvent,
      and(
        eq(listenEvent.workspaceId, workspaceId),
        eq(listenEvent.type, "play_start"),
        gte(listenEvent.createdAt, start),
        lt(listenEvent.createdAt, end),
      ),
    ),
    database.$count(
      feedback,
      and(
        eq(feedback.workspaceId, workspaceId),
        gte(feedback.updatedAt, start),
        lt(feedback.updatedAt, end),
      ),
    ),
    database.$count(
      reply,
      and(
        eq(reply.workspaceId, workspaceId),
        gte(reply.receivedAt, start),
        lt(reply.receivedAt, end),
      ),
    ),
  ]);
  return { opens, plays, feedback: feedbackCount, replies };
}
