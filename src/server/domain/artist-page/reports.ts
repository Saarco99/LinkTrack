import { z } from "zod";

/*
 * Reports about artist pages (ADR-0010). Anybody can send one without an
 * account, so as little as possible is asked and kept.
 */

/** What can be wrong with a page, in the order it is offered. */
export const PAGE_REPORT_REASONS = ["not_theirs", "pretends", "illegal", "other"] as const;
export type PageReportReason = (typeof PAGE_REPORT_REASONS)[number];

export const PAGE_REPORT_WORDS_MAX = 1000;
/** As long as an email address can be. */
export const EMAIL_MAX = 254;

/** One address on the internet, counted in memory only. */
export const REPORTS_A_VISITOR = { limit: 5, windowMs: 60 * 60_000 } as const;
/** One page in a day. An admin needs a few to look, and nobody can fill the database with more. */
export const REPORTS_A_PAGE_AND_DAY = 20;

/** After the decision, for questions about it. */
export const DECIDED_KEPT_DAYS = 90;
/** One that nobody ever decided about. */
export const WAITING_KEPT_DAYS = 365;

export type PageReportField = "reason" | "words" | "email";
export type PageReportValues = Record<PageReportField, string>;
export type PageReportError = "noReason" | "noWords" | "tooLong" | "badEmail";
export type PageReportErrors = Partial<Record<PageReportField, PageReportError>>;

const emptyIsNull = (text: string): string | null => text || null;
const reportSchema = z
  .object({
    reason: z.enum(PAGE_REPORT_REASONS, { error: "noReason" }),
    words: z
      .string()
      // Keeps line breaks and nothing else that is not a letter or a sign.
      .transform((typed) =>
        typed
          .replace(/\r\n?/g, "\n")
          .replace(/[^\P{Cc}\n]/gu, "")
          .trim(),
      )
      .pipe(z.string().max(PAGE_REPORT_WORDS_MAX, { error: "tooLong" }))
      .transform(emptyIsNull),
    /** Only for an answer. */
    email: z
      .string()
      .trim()
      .pipe(
        z.union([
          z.literal(""),
          z.email({ error: "badEmail" }).max(EMAIL_MAX, { error: "badEmail" }),
        ]),
      )
      .transform(emptyIsNull),
  })
  .refine(({ reason, words }) => reason !== "other" || words !== null, {
    path: ["words"],
    error: "noWords",
  });
export type PageReportInput = z.output<typeof reportSchema>;

/** What a browser sends from the form, also without JavaScript. */
export function readPageReport(
  sent: URLSearchParams,
): { ok: true; report: PageReportInput } | { ok: false; errors: PageReportErrors } {
  const read = reportSchema.safeParse(typedIn(sent));
  if (read.success) return { ok: true, report: read.data };
  const errors: PageReportErrors = {};
  // The words of the schema above are the errors, one for each field.
  for (const { path, message } of read.error.issues) {
    errors[path[0] as PageReportField] ??= message as PageReportError;
  }
  return { ok: false, errors };
}

/** What stood in the fields, for showing it again. */
export const typedIn = (sent: URLSearchParams): PageReportValues => ({
  reason: sent.get("reason") ?? "",
  words: sent.get("words") ?? "",
  email: sent.get("email") ?? "",
});
