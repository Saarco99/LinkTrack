import "server-only";
import { aliasedTable, and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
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

/** An artist reports a comment on their own track. The words are kept as they are now. */
export async function reportComment(
  input: { workspaceId: string; userId: string; noteId: string } & ReportInput,
): Promise<ReportResult> {
  const { workspaceId, userId, noteId } = input;
  const result = await db().transaction(async (tx) => {
    const [reporter] = await tx
      .select({ address: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId))
      .for("no key update");
    const [note] = await tx
      .select({
        entryId: poolReaction.entryId,
        writer: poolReaction.userId,
        comment: poolReaction.comment,
        title: poolEntry.title,
      })
      .from(poolReaction)
      .innerJoin(poolEntry, eq(poolEntry.id, poolReaction.entryId))
      .where(
        and(
          eq(poolReaction.workspaceId, workspaceId),
          eq(poolReaction.id, noteId),
          isNotNull(poolReaction.comment),
        ),
      )
      // Waits for a listener who leaves, or an admin who deletes it, right now.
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
      writer: { userId: writer.id, email: writer.email },
      reporterEmail: reporter.email,
      decision: poolReport.decision,
      createdAt: poolReport.createdAt,
    })
    .from(poolReport)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReport.entryId))
    .leftJoin(writer, eq(writer.id, poolReport.commentUserId))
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
  /** Null when the listener has left, or nothing was deleted. */
  writer: Person | null;
  reporter: Person | null;
}

/**
 * Deletes a reported comment, or leaves it. The listener cannot write another
 * one on that stay after a deletion. Null when somebody decided before.
 */
export async function decideAboutComment(input: {
  reportId: string;
  adminUserId: string;
  /** Null: the comment stays. */
  deleteBecause: string | null;
}): Promise<CommentDecision | null> {
  const { reportId, adminUserId, deleteBecause } = input;
  return db().transaction(async (tx) => {
    const [report] = await tx
      .update(poolReport)
      .set({ decision: deleteBecause === null ? "kept" : "taken_out", decidedAt: sql`now()` })
      .where(
        and(eq(poolReport.id, reportId), poolReport.aboutComment, isNull(poolReport.decidedAt)),
      )
      .returning({
        entryId: poolReport.entryId,
        writer: poolReport.commentUserId,
        reporter: poolReport.reporterUserId,
      });
    if (!report) return null;
    const person = async (userId: string | null): Promise<Person | null> => {
      if (userId === null) return null;
      const [found] = await tx
        .select({ address: user.email, name: user.name })
        .from(user)
        .where(eq(user.id, userId));
      return found ?? null;
    };
    let deleted = false;
    if (deleteBecause !== null && report.writer !== null) {
      const rows = await tx
        .update(poolReaction)
        .set({ comment: null, commentedAt: null, commentRemovedAt: sql`now()` })
        .where(
          and(
            eq(poolReaction.entryId, report.entryId),
            eq(poolReaction.userId, report.writer),
            isNotNull(poolReaction.comment),
          ),
        )
        .returning({ id: poolReaction.id });
      deleted = rows.length > 0;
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
      writer: deleted ? await person(report.writer) : null,
      reporter: await person(report.reporter),
    };
  });
}
