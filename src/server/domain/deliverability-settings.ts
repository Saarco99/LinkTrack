import { z } from "zod";

export const UNSUBSCRIBE_URL_PLACEHOLDER = "{{unsubscribe_url}}";
export const DEFAULT_OPT_OUT_LINE = `Not for you? Let me know here:\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;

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
  optOutLine: optOutLineSchema,
});

export type DeliverabilitySettings = z.infer<typeof deliverabilitySettingsSchema>;
