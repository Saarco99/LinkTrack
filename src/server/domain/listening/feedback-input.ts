import { z } from "zod";
import {
  EMPTY_FEEDBACK,
  FEEDBACK_COMMENT_MAX,
  SHORT_ANSWER_MAX,
  SHORT_TEXT_MAX,
  WILL_PLAY_ANSWERS,
} from "./feedback";

// Apart from feedback.ts, which the listening page's form loads: only the
// server checks an answer, and Zod would come along to every listener.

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
