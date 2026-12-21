import "server-only";
import { cache } from "react";
import type { z } from "zod";
import {
  answersInputSchemaFor,
  snapshotAnswers,
  type GivenAnswer,
} from "@/server/domain/own-questions";
import { EMPTY_EXTRAS, shownExtrasOf, type SavedExtras } from "@/server/domain/page-extras";
import { listLinkAnswers, saveAnswers } from "@/server/repositories/feedback-answers";
import { getListeningExtras } from "@/server/repositories/listening-extras";
import { isArtistVisitor, openListenLink } from "./listening";
import { hasBenefit } from "./plans";

/**
 * The questions and links recipients see now: each only while the plan
 * includes it, checked on every page like the look, so a plan that ends takes
 * them off at once and the saved ones come back with the plan.
 */
export async function shownExtras(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<SavedExtras> {
  const [saved, ownQuestions, moreFromMe] = await Promise.all([
    getListeningExtras(workspaceId),
    hasBenefit(workspaceId, "ownQuestions", now, plansOn),
    hasBenefit(workspaceId, "moreFromMe", now, plansOn),
  ]);
  return shownExtrasOf(saved, { ownQuestions, moreFromMe });
}

export interface ListenExtras extends SavedExtras {
  /** What this link answered before, for the form. */
  answers: GivenAnswer[];
}

/** The extras behind a recipient's address; none for a link that is not open. */
export const extrasOfListenToken = cache(async (token: string): Promise<ListenExtras> => {
  const link = await openListenLink(token);
  if (!link) return { ...EMPTY_EXTRAS, answers: [] };
  const extras = await shownExtras(link.workspaceId);
  const answers =
    extras.questions.length > 0 ? await listLinkAnswers(link.workspaceId, link.id) : [];
  return { ...extras, answers };
});

export type AnswersResult =
  | { ok: true; created: boolean }
  | { ok: false; error: "unavailable" | "preview" }
  | { ok: false; error: "invalid"; issues: z.core.$ZodIssue[] };

/**
 * A recipient's answers to the artist's own questions. Like the feedback, the
 * token is the credential, a closed link and the artist's own preview save
 * nothing, and only the questions the page asks now are answered: after the
 * plan ends the page asks none, so nothing is saved.
 */
export async function submitAnswers(input: {
  token: string;
  form: Record<string, unknown>;
  headers: Headers;
  now?: Date;
  plansOn?: boolean;
}): Promise<AnswersResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const { questions } = await shownExtras(link.workspaceId, now, input.plansOn);
  if (questions.length === 0) return { ok: false, error: "unavailable" };
  const parsed = answersInputSchemaFor(questions).safeParse(input.form);
  if (!parsed.success) return { ok: false, error: "invalid", issues: parsed.error.issues };
  const saved = await saveAnswers(
    link.workspaceId,
    link.id,
    snapshotAnswers(questions, parsed.data),
    now,
  );
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}
