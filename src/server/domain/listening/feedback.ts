import { z } from "zod";

export const WILL_PLAY_ANSWERS = ["yes", "maybe", "no"] as const;
export type WillPlay = (typeof WILL_PLAY_ANSWERS)[number];

export const FEEDBACK_COMMENT_MAX = 2000;
const SHORT_TEXT_MAX = 100;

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
  })
  .superRefine((input, ctx) => {
    const answered = [
      input.rating,
      input.willPlay,
      input.preferredVersion,
      input.favoriteTrack,
      input.comment,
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
