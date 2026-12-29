import "server-only";
import { aliasedTable, and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { poolEntry, poolReaction, poolReport, user } from "@/server/db/schema";
import type { ReportInput, ReportReason } from "@/server/domain/pool-reports";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import type { Person } from "./pool-emails";
import {
  adminsToTell,
  reportedTooMuch,
  REPORTS_PAGE_SIZE,
  type ReportResult,
} from "./pool-reports";

/*
 * Reports about what a listener wrote to an artist (ADR-0007 section 8). Only
 * the artist reads a comment, so only the artist reports one.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Holds these accounts, always in the same order, and tells who they are. */
async function lockPeople(
  tx: Transaction,
  userIds: readonly string[],
): Promise<Map<string, Person>> {
  const rows = await tx
    .select({ id: user.id, address: user.email, name: user.name })
    .from(user)
    .where(inArray(user.id, [...userIds]))
    .orderBy(user.id)
    .for("no key update");
  return new Map(rows.map(({ id, ...person }) => [id, person]));
}

/** An artist reports a comment on their own track. The words are kept as they are now. */
export async function reportComment(
  input: { workspaceId: string; userId: string; noteId: string } & ReportInput,
): Promise<ReportResult> {
  const { workspaceId, userId, noteId } = input;
  const result = await db().transaction(async (tx) => {
    const wanted = and(
      eq(poolReaction.workspaceId, workspaceId),
      eq(poolReaction.id, noteId),
      isNotNull(poolReaction.comment),
    );
    const [found] = await tx
      .select({ writer: poolReaction.userId })
      .from(poolReaction)
      .where(wanted);
    if (!found) return { ok: false, code: "gone" } as const;
    // Both accounts before the comment, as when somebody leaves the pool.
    const people = await lockPeople(tx, [userId, found.writer]);
    const reporter = people.get(userId);
    const [note] = await tx
      .select({
        entryId: poolReaction.entryId,
        writer: poolReaction.userId,
        comment: poolReaction.comment,
        title: poolEntry.title,
      })
      .from(poolReaction)
      .innerJoin(poolEntry, eq(poolEntry.id, poolReaction.entryId))
      .where(wanted)
      .for("share", { of: poolReaction });
    if (!reporter || !note) return { ok: false, code: "gone" } as const;
    if (await reportedTooMuch(tx, userId)) return { ok: false, code: "too_many" } as const;
    const added = await tx
      .insert(poolReport)
      .values({
        workspaceId,
        entryId: note.entryId,
        reporterUserId: userId,
        reason: input.reason,
        words: input.words ?? null,
        aboutComment: true,
        commentUserId: note.writer,
        comment: note.comment,
      })
      .onConflictDoNothing()
      .returning({ id: poolReport.id });
    if (added.length === 0) return { ok: false, code: "already" } as const;
    return { ok: true, track: note.title, reporter } as const;
  });
  return result.ok ? { ...result, admins: await adminsToTell() } : result;
}

export interface ReportedComment {
  id: string;
  track: string;
  reason: ReportReason;
  words: string | null;
  /** As it was reported; null when the listener has left. */
  comment: string | null;
  /** What the artist reads now; null when the listener deleted it, or an admin did. */
  now: string | null;
  writer: { userId: string; email: string } | null;
  reporterEmail: string | null;
  decision: "taken_out" | "kept" | null;
  createdAt: Date;
}

/** Admin side: comments that wait for a decision, longest first, or the decided ones, latest first. */
export async function listReportedComments(input: {
  waiting: boolean;
  page: number;
}): Promise<{ comments: ReportedComment[]; hasMore: boolean }> {
  const writer = aliasedTable(user, "writer");
  const reporter = aliasedTable(user, "reporter");
  const rows = await db()
    .select({
      id: poolReport.id,
      track: poolEntry.title,
      reason: poolReport.reason,
      words: poolReport.words,
      comment: poolReport.comment,
      now: poolReaction.comment,
      writer: { userId: writer.id, email: writer.email },
      reporterEmail: reporter.email,
      decision: poolReport.decision,
      createdAt: poolReport.createdAt,
    })
    .from(poolReport)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReport.entryId))
    .leftJoin(writer, eq(writer.id, poolReport.commentUserId))
    .leftJoin(
      poolReaction,
      and(
        eq(poolReaction.entryId, poolReport.entryId),
        eq(poolReaction.userId, poolReport.commentUserId),
      ),
    )
    .leftJoin(reporter, eq(reporter.id, poolReport.reporterUserId))
    .where(
      and(
        poolReport.aboutComment,
        input.waiting ? isNull(poolReport.decidedAt) : isNotNull(poolReport.decidedAt),
      ),
    )
    .orderBy(input.waiting ? asc(poolReport.createdAt) : desc(poolReport.decidedAt), poolReport.id)
    .limit(REPORTS_PAGE_SIZE + 1)
    .offset((input.page - 1) * REPORTS_PAGE_SIZE);
  return { comments: rows.slice(0, REPORTS_PAGE_SIZE), hasMore: rows.length > REPORTS_PAGE_SIZE };
}

export interface CommentDecision {
  track: string;
  /** Null when the listener has left, or the comment stays. */
  writer: Person | null;
  reporter: Person | null;
}

/**
 * Deletes a reported comment, or leaves it. The listener cannot write another
 * one on that stay after a deletion, also when they emptied the field first.
 * Null when somebody decided before.
 */
export async function decideAboutComment(input: {
  reportId: string;
  adminUserId: string;
  /** Null: the comment stays. */
  deleteBecause: string | null;
}): Promise<CommentDecision | null> {
  const { reportId, adminUserId, deleteBecause } = input;
  return db().transaction(async (tx) => {
    const [about] = await tx
      .select({ writer: poolReport.commentUserId, reporter: poolReport.reporterUserId })
      .from(poolReport)
      .where(eq(poolReport.id, reportId));
    // Waits for either of them leaving the pool right now, before any other row.
    const people = await lockPeople(
      tx,
      [about?.writer, about?.reporter].filter((id) => id != null),
    );
    const [report] = await tx
      .update(poolReport)
      .set({ decision: deleteBecause === null ? "kept" : "taken_out", decidedAt: sql`now()` })
      .where(
        and(eq(poolReport.id, reportId), poolReport.aboutComment, isNull(poolReport.decidedAt)),
      )
      .returning({
        entryId: poolReport.entryId,
        workspaceId: poolReport.workspaceId,
        writer: poolReport.commentUserId,
        reporter: poolReport.reporterUserId,
      });
    if (!report) return null;
    const writer = report.writer === null ? null : (people.get(report.writer) ?? null);
    if (deleteBecause !== null && report.writer !== null) {
      const deleted = { comment: null, commentedAt: null, commentRemovedAt: sql`now()` };
      await tx
        .insert(poolReaction)
        .values({
          entryId: report.entryId,
          workspaceId: report.workspaceId,
          userId: report.writer,
          ...deleted,
        })
        .onConflictDoUpdate({
          target: [poolReaction.entryId, poolReaction.userId],
          set: deleted,
        });
    }
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: deleteBecause === null ? "pool_comment_kept" : "pool_comment_deleted",
        targetType: "user",
        ...(report.writer === null ? {} : { targetId: report.writer }),
        ...(deleteBecause === null ? {} : { note: deleteBecause }),
      },
      tx,
    );
    const [entry] = await tx
      .select({ title: poolEntry.title })
      .from(poolEntry)
      .where(eq(poolEntry.id, report.entryId));
    return {
      track: entry?.title ?? "",
      writer: deleteBecause === null ? null : writer,
      reporter: report.reporter === null ? null : (people.get(report.reporter) ?? null),
    };
  });
}
