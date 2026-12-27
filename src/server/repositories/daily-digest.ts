import "server-only";
import { and, asc, count, countDistinct, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  auditLog,
  digestDelivery,
  feedback,
  listenEvent,
  listenSession,
  reply,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { MAX_DAILY_DIGEST_ATTEMPTS, type DailyDigestActivity } from "@/server/domain/daily-digest";
import { isFirstPlayOfVisit } from "./first-play";
import { notSampleLink, notSampleReply } from "./sample-data";

export interface DailyDigestRecipient {
  workspaceId: string;
  userId: string;
  name: string;
  email: string;
  /** The workspace's, which decides when the digest goes and what it covers. */
  timeZone: string;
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
      userId: user.id,
      name: user.name,
      email: user.email,
      timeZone: workspace.timezone,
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

export interface DailyDigestKey {
  workspaceId: string;
  userId: string;
  /** The day the digest covers in the owner's zone, as YYYY-MM-DD. */
  date: string;
}

/** Certainly not delivered, and not tried too often yet. */
const mayTryAgain = () =>
  and(eq(digestDelivery.status, "failed"), lt(digestDelivery.attempts, MAX_DAILY_DIGEST_ATTEMPTS));

/** Whether `claimDailyDigest` would work now; only the claim itself is binding. */
export async function canClaimDailyDigest(key: DailyDigestKey): Promise<boolean> {
  const [row] = await db()
    .select({ open: sql<boolean>`${mayTryAgain()}` })
    .from(digestDelivery)
    .where(
      and(
        eq(digestDelivery.workspaceId, key.workspaceId),
        eq(digestDelivery.userId, key.userId),
        eq(digestDelivery.digestDate, key.date),
      ),
    );
  return row?.open ?? true;
}

/**
 * Claims one digest before it is sent, in a single atomic statement. True
 * when this run may send it: nobody claimed it yet, or the last attempt
 * certainly failed and it was not tried too often. A digest that is being sent, was sent, or may have
 * arrived is never claimed again.
 */
export async function claimDailyDigest(key: DailyDigestKey): Promise<boolean> {
  const claimed = await db()
    .insert(digestDelivery)
    .values({ workspaceId: key.workspaceId, userId: key.userId, digestDate: key.date })
    .onConflictDoUpdate({
      target: [digestDelivery.workspaceId, digestDelivery.userId, digestDelivery.digestDate],
      set: {
        status: "sending",
        attempts: sql`${digestDelivery.attempts} + 1`,
        failureCode: null,
        claimedAt: sql`now()`,
      },
      setWhere: mayTryAgain(),
    })
    .returning({ workspaceId: digestDelivery.workspaceId });
  return claimed.length > 0;
}

/** Records how a claimed digest ended. `failed` releases it for a retry. */
export async function finishDailyDigest(
  key: DailyDigestKey,
  outcome: { status: "sent" } | { status: "failed" | "rejected" | "unknown"; failureCode: string },
): Promise<void> {
  await db()
    .update(digestDelivery)
    .set(
      outcome.status === "sent"
        ? { status: "sent", sentAt: sql`now()`, failureCode: null }
        : { status: outcome.status, failureCode: outcome.failureCode },
    )
    .where(
      and(
        eq(digestDelivery.workspaceId, key.workspaceId),
        eq(digestDelivery.userId, key.userId),
        eq(digestDelivery.digestDate, key.date),
        eq(digestDelivery.status, "sending"),
      ),
    );
}

/**
 * Counts first-party activity in one workspace for the window [start, end).
 * The digest passes one whole day in the owner's zone, midnight to midnight,
 * so the totals match the date the email names.
 *
 * - opens: listening links opened that day (the page, or the SoundCloud
 *   link), each link once however often the recipient came back;
 * - soundcloud: links whose SoundCloud link was pressed that day, each once;
 * - plays: listening sessions that started playing (one per session, also when
 *   it played several tracks of a release);
 * - feedback: feedback first given that day (a later edit is not new);
 * - replies: replies received that day.
 */
export async function getDailyDigestActivity(
  workspaceId: string,
  start: Date,
  end: Date,
): Promise<DailyDigestActivity> {
  const database = db();
  const linksWith = (types: ("page_view" | "soundcloud_open")[]) =>
    database
      .select({ links: countDistinct(listenSession.listenLinkId) })
      .from(listenEvent)
      .innerJoin(
        listenSession,
        and(
          eq(listenSession.workspaceId, listenEvent.workspaceId),
          eq(listenSession.id, listenEvent.listenSessionId),
        ),
      )
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          inArray(listenEvent.type, types),
          gte(listenEvent.createdAt, start),
          lt(listenEvent.createdAt, end),
          notSampleLink(listenSession.listenLinkId),
        ),
      );
  // Sample activity is fictional: the digest only ever reports real people.
  const [[opened], [soundcloud], [played], feedbackCount, replies] = await Promise.all([
    linksWith(["page_view", "soundcloud_open"]),
    linksWith(["soundcloud_open"]),
    database
      .select({ plays: count() })
      .from(listenEvent)
      .innerJoin(
        listenSession,
        and(
          eq(listenSession.workspaceId, listenEvent.workspaceId),
          eq(listenSession.id, listenEvent.listenSessionId),
        ),
      )
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          eq(listenEvent.type, "play_start"),
          isFirstPlayOfVisit(),
          gte(listenEvent.createdAt, start),
          lt(listenEvent.createdAt, end),
          notSampleLink(listenSession.listenLinkId),
        ),
      ),
    database.$count(
      feedback,
      and(
        eq(feedback.workspaceId, workspaceId),
        gte(feedback.createdAt, start),
        lt(feedback.createdAt, end),
        notSampleLink(feedback.listenLinkId),
      ),
    ),
    database.$count(
      reply,
      and(
        eq(reply.workspaceId, workspaceId),
        gte(reply.receivedAt, start),
        lt(reply.receivedAt, end),
        notSampleReply(reply.messageId),
      ),
    ),
  ]);
  return {
    opens: opened?.links ?? 0,
    soundcloud: soundcloud?.links ?? 0,
    plays: played?.plays ?? 0,
    feedback: feedbackCount,
    replies,
  };
}
