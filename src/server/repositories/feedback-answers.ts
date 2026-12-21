import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { feedbackAnswer, listenLink } from "@/server/db/schema";
import type { AnswerSnapshot, GivenAnswer } from "@/server/domain/own-questions";

/*
 * Recipients' answers to the artist's own questions. They are personal data:
 * they go with the listening link (ON DELETE CASCADE), erasing the contact
 * deletes them (contacts.ts), and they never reach a log.
 */

export interface ShownAnswer {
  questionId: string;
  /** The question as it was asked when this answer was given. */
  questionText: string;
  answer: string;
  answeredAt: Date;
}

/** What this link answered before, to fill the form in again. */
export async function listLinkAnswers(
  workspaceId: string,
  listenLinkId: string,
): Promise<GivenAnswer[]> {
  return db()
    .select({ questionId: feedbackAnswer.questionId, answer: feedbackAnswer.answer })
    .from(feedbackAnswer)
    .where(
      and(
        eq(feedbackAnswer.workspaceId, workspaceId),
        eq(feedbackAnswer.listenLinkId, listenLinkId),
      ),
    );
}

/**
 * Saves the answers of one link. A question answered again gets the new
 * answer and the question's words as they are now; questions left blank
 * keep their earlier answer. Null when the link is gone.
 */
export async function saveAnswers(
  workspaceId: string,
  listenLinkId: string,
  answers: readonly AnswerSnapshot[],
  now: Date,
): Promise<{ created: boolean } | null> {
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;
    let created = false;
    for (const { questionId, questionText, kind, position, answer } of answers) {
      const values = { questionText, questionKind: kind, position, answer, updatedAt: now };
      const [row] = await tx
        .insert(feedbackAnswer)
        .values({ workspaceId, listenLinkId, questionId, ...values, createdAt: now })
        .onConflictDoUpdate({
          target: [feedbackAnswer.listenLinkId, feedbackAnswer.questionId],
          set: values,
        })
        // xmax is 0 only for a freshly inserted row.
        .returning({ created: sql<boolean>`(xmax = 0)` });
      created ||= row?.created ?? false;
    }
    return { created };
  });
}

/** The answers of these links, oldest question first, for reports and the timeline. */
export async function listAnswersByLink(
  workspaceId: string,
  listenLinkIds: readonly string[],
): Promise<Map<string, ShownAnswer[]>> {
  const byLink = new Map<string, ShownAnswer[]>();
  if (listenLinkIds.length === 0) return byLink;
  const rows = await db()
    .select({
      listenLinkId: feedbackAnswer.listenLinkId,
      questionId: feedbackAnswer.questionId,
      questionText: feedbackAnswer.questionText,
      answer: feedbackAnswer.answer,
      answeredAt: feedbackAnswer.updatedAt,
    })
    .from(feedbackAnswer)
    .where(
      and(
        eq(feedbackAnswer.workspaceId, workspaceId),
        inArray(feedbackAnswer.listenLinkId, [...listenLinkIds]),
      ),
    )
    .orderBy(asc(feedbackAnswer.position), asc(feedbackAnswer.questionId));
  for (const { listenLinkId, ...answer } of rows) {
    byLink.set(listenLinkId, [...(byLink.get(listenLinkId) ?? []), answer]);
  }
  return byLink;
}
