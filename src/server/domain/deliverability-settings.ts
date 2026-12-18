import { z } from "zod";

export const UNSUBSCRIBE_URL_PLACEHOLDER = "{{unsubscribe_url}}";

/** Full opt-out wording from a translated sentence: the link goes on its own line. */
export function optOutLineWith(sentence: string): string {
  return `${sentence}\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;
}

/** A workspace's own wording, or the translated default when it has none. */
export function resolveOptOutLine(stored: string | null, defaultLine: string): string {
  return stored ?? defaultLine;
}

/**
 * What to store for submitted wording: null when it is the translated default,
 * so the workspace keeps following the translation instead of freezing one
 * language's text.
 */
export function optOutLineToStore(submitted: string, defaultLine: string): string | null {
  return submitted === defaultLine ? null : submitted;
}

export const optOutLineSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n") : value),
  z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .max(240, { error: "tooLong" })
    .refine((value) => !/[^\P{Cc}\n]/u.test(value), { error: "invalidText" })
    .refine((value) => value.split(UNSUBSCRIBE_URL_PLACEHOLDER).length === 2, {
      error: "missingUnsubscribeLink",
    })
    .refine((value) => value.replace(UNSUBSCRIBE_URL_PLACEHOLDER, "").trim().length > 0, {
      error: "required",
    }),
);

export const deliverabilitySettingsSchema = z.object({
  listUnsubscribeHeader: z.boolean(),
  /** Off leaves the line out of messages; the wording is kept for turning it back on. */
  optOutLineEnabled: z.boolean(),
  optOutLine: optOutLineSchema,
});

export type DeliverabilitySettings = z.infer<typeof deliverabilitySettingsSchema>;
