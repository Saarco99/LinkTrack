import { z } from "zod";

/** What can be wrong with a track in the pool, in the order it is offered. */
export const REPORT_REASONS = ["not_theirs", "illegal", "misleading", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_WORDS_MAX = 1000;
export const ADMIN_REASON_MAX = 1000;

/** Reports one listener may send in a day: enough for a bad day, too few to flood the admin. */
export const REPORTS_A_DAY = 10;

/** What can be wrong with a comment to an artist. */
export const COMMENT_REPORT_REASONS = REPORT_REASONS.filter((reason) => reason !== "not_theirs");

export const REPORT_FIELDS = ["reason", "words"] as const;
export const reportSchema = z
  .object({
    reason: z.enum(REPORT_REASONS, { error: "required" }),
    words: z.string().max(REPORT_WORDS_MAX, { error: "tooLong" }).optional(),
  })
  .refine(({ reason, words }) => reason !== "other" || words !== undefined, {
    path: ["words"],
    error: "required",
  });
export type ReportInput = z.output<typeof reportSchema>;

/** Why an admin took a track out, deleted a comment or blocked an account. The person reads it. */
export const adminReasonSchema = z.object({
  reason: z
    .string({ error: "required" })
    .min(3, { error: "required" })
    .max(ADMIN_REASON_MAX, { error: "tooLong" }),
});
