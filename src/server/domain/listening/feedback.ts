import { z } from "zod";

export const WILL_PLAY_ANSWERS = ["yes", "maybe", "no"] as const;
export type WillPlay = (typeof WILL_PLAY_ANSWERS)[number];

export const FEEDBACK_COMMENT_MAX = 2000;
const SHORT_TEXT_MAX = 100;
/** A written answer to one of the artist's own questions. */
export const SHORT_ANSWER_MAX = 300;

export const FEEDBACK_FIELDS = [
  "rating",
  "willPlay",
  "preferredVersion",
  "favoriteTrack",
  "comment",
  "publicCredit",
  "creditName",
] as const;

/** Issue with an empty path: the whole form, not one field. */
export const EMPTY_FEEDBACK = "emptyFeedback";

/**
 * The recipient's feedback form. Error messages are codes the page translates.
 * Blank fields arrive as undefined (see readForm), so "optional" means "may be
 * blank", and a checkbox that is not ticked is simply absent.
 */
export const feedbackInputSchema = z
  .object({
    rating: z
      .string()
      .regex(/^[1-5]$/, { error: "invalidChoice" })
      .transform(Number)
      .optional(),
    willPlay: z.enum(WILL_PLAY_ANSWERS, { error: "invalidChoice" }).optional(),
    preferredVersion: z.string().max(SHORT_TEXT_MAX, { error: "tooLong" }).optional(),
    /** On a release: the track they liked best. The server checks that it is on it. */
    favoriteTrack: z.uuid({ error: "invalidChoice" }).optional(),
    comment: z.string().max(FEEDBACK_COMMENT_MAX, { error: "tooLong" }).optional(),
    publicCredit: z
      .literal("on", { error: "invalidChoice" })
      .optional()
      .transform((value) => value === "on"),
    creditName: z.string().max(SHORT_TEXT_MAX, { error: "tooLong" }).optional(),
    /**
     * Written answers to the artist's own questions, each with the question the
     * browser showed. An empty answer clears one given before.
     */
    ownAnswers: z
      .array(
        z.object({
          question: z.string(),
          answer: z.string().max(SHORT_ANSWER_MAX, { error: "tooLong" }),
        }),
      )
      .optional(),
  })
  .superRefine((input, ctx) => {
    const answered = [
      input.rating,
      input.willPlay,
      input.preferredVersion,
      input.favoriteTrack,
      input.comment,
      input.ownAnswers?.find(({ answer }) => answer !== ""),
    ].some((value) => value !== undefined);
    if (!answered) ctx.addIssue({ code: "custom", path: [], message: EMPTY_FEEDBACK });
    if (input.publicCredit && input.creditName === undefined) {
      ctx.addIssue({ code: "custom", path: ["creditName"], message: "creditNameRequired" });
    }
  })
  // A credit name is kept only with consent to be named.
  .transform((input) => ({
    ...input,
    creditName: input.publicCredit ? input.creditName : undefined,
  }));

export type FeedbackInput = z.output<typeof feedbackInputSchema>;

/** What is saved of a comment: the words, and the question they answered if it is known. */
export interface SavedComment {
  comment: string | null;
  commentQuestion: string | null;
}

/**
 * The question to put above the comment box. A saved comment keeps the
 * question it answered for as long as it is there, whatever the page asks by
 * now, so an old answer never stands under a question the person did not see.
 */
export const askedQuestion = (saved: SavedComment | null, current: string): string =>
  (saved?.comment ? saved.commentQuestion : null) ?? current;

/**
 * The question to save with a comment: the one the server asks. What the
 * browser says it showed is only compared with it and never saved. False: the
 * words changed after the page was opened, so this answers another question.
 */
export function answeredQuestion(
  comment: string | null,
  saved: SavedComment | null,
  question: { current: string; shown: string | null },
): string | null | false {
  // Without the question the page showed, nobody knows which one was answered.
  if (comment === null || question.shown === null) return null;
  if (question.shown !== askedQuestion(saved, question.current)) return false;
  // From before questions were saved, and sent again as it was: still unknown.
  if (saved?.comment === comment && saved.commentQuestion === null) return null;
  return question.shown;
}

/** The question to show above a comment: only one that says more than the usual text. */
export const questionToShow = (question: string | null, usual: string): string | null =>
  question === usual ? null : question;
