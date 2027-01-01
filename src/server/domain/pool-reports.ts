import { z } from "zod";

/** What can be wrong with a track in the pool, in the order it is offered. */
export const REPORT_REASONS = [
  "not_theirs",
  "made_by_ai",
  "illegal",
  "misleading",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_WORDS_MAX = 1000;
export const ADMIN_REASON_MAX = 1000;

/** Reports one listener may send in a day: enough for a bad day, too few to flood the admin. */
export const REPORTS_A_DAY = 10;

/** What can be wrong with a message in a chat. */
export const MESSAGE_REPORT_REASONS = [
  "illegal",
  "misleading",
  "other",
] as const satisfies readonly ReportReason[];

export const REPORT_FIELDS = ["reason", "words"] as const;
const reportWith = <Reason extends ReportReason>(reasons: readonly Reason[]) =>
  z
    .object({
      reason: z.enum(reasons, { error: "required" }),
      words: z.string().max(REPORT_WORDS_MAX, { error: "tooLong" }).optional(),
    })
    .refine(({ reason, words }) => reason !== "other" || words !== undefined, {
      path: ["words"],
      error: "required",
    });
export const reportSchema = reportWith(REPORT_REASONS);
export const messageReportSchema = reportWith(MESSAGE_REPORT_REASONS);
export type ReportInput = z.output<typeof reportSchema>;

/** Why an admin took a track out, deleted a message or blocked an account. The person reads it. */
export const adminReasonSchema = z.object({
  reason: z
    .string({ error: "required" })
    .min(3, { error: "required" })
    .max(ADMIN_REASON_MAX, { error: "tooLong" }),
});
