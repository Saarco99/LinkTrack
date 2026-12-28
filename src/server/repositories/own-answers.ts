import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { feedbackAnswer } from "@/server/db/schema";
import type { OwnAnswer } from "@/server/domain/page-questions";
import type { Executor } from "./messages";

/**
 * Answers to the artist's own questions by feedback, in the order they were
 * first given. For the artist and for the person who gave them: no shared
 * report reads these.
 */
export async function listOwnAnswers(
  workspaceId: string,
  feedbackIds: readonly string[],
  executor: Executor = db(),
): Promise<Map<string, OwnAnswer[]>> {
  const byFeedback = new Map<string, OwnAnswer[]>();
  if (feedbackIds.length === 0) return byFeedback;
  const rows = await executor
    .select({
      feedbackId: feedbackAnswer.feedbackId,
      kind: feedbackAnswer.kind,
      question: feedbackAnswer.question,
      answer: feedbackAnswer.answer,
    })
    .from(feedbackAnswer)
    .where(
      and(
        eq(feedbackAnswer.workspaceId, workspaceId),
        inArray(feedbackAnswer.feedbackId, [...feedbackIds]),
      ),
    )
    .orderBy(asc(feedbackAnswer.createdAt), asc(feedbackAnswer.question));
  for (const { feedbackId, ...answer } of rows) {
    byFeedback.set(feedbackId, [...(byFeedback.get(feedbackId) ?? []), answer]);
  }
  return byFeedback;
}

/** Saves answers in the caller's transaction; an earlier one to the same question is replaced. */
export async function storeOwnAnswers(
  executor: Executor,
  workspaceId: string,
  feedbackId: string,
  answers: readonly OwnAnswer[],
): Promise<void> {
  if (answers.length === 0) return;
  await executor
    .insert(feedbackAnswer)
    .values(answers.map((answer) => ({ workspaceId, feedbackId, ...answer })))
    .onConflictDoUpdate({
      target: [feedbackAnswer.feedbackId, feedbackAnswer.kind, feedbackAnswer.question],
      set: { answer: sql`excluded.answer`, updatedAt: new Date() },
    });
}

/** Deletes the written answers to these questions: the person emptied the box. */
export async function clearWrittenAnswers(
  executor: Executor,
  workspaceId: string,
  feedbackId: string,
  questions: readonly string[],
): Promise<void> {
  if (questions.length === 0) return;
  await executor
    .delete(feedbackAnswer)
    .where(
      and(
        eq(feedbackAnswer.workspaceId, workspaceId),
        eq(feedbackAnswer.feedbackId, feedbackId),
        eq(feedbackAnswer.kind, "short_text"),
        inArray(feedbackAnswer.question, [...questions]),
      ),
    );
}
