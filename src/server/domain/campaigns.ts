import { z } from "zod";
import { parsePlayLimit } from "./listening/access";

/** Settings fields of the campaign form, in form order. */
export const CAMPAIGN_FIELDS = [
  "name",
  "trackId",
  "channelAccountId",
  "linkExpiryDays",
  "allowDownload",
  "feedbackBeforeDownload",
  "playLimit",
] as const;

export const campaignLimits = {
  name: 120,
  subject: 200,
  body: 10_000,
  linkExpiryDays: { min: 1, max: 365 },
} as const;

const requiredText = (max: number) =>
  z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .max(max, { error: "tooLong" });

/**
 * Campaign settings. Phase 1 delivers by email only, so the mail account is
 * required; assisted channels (SoundCloud, Trackstack) arrive in Phase 2.
 */
export const campaignSettingsSchema = z.object({
  name: requiredText(campaignLimits.name),
  trackId: z.uuid({ error: "invalidChoice" }),
  channelAccountId: z.uuid({ error: "invalidChoice" }),
  linkExpiryDays: z.coerce
    .number({ error: "invalidNumber" })
    .int({ error: "invalidNumber" })
    .min(campaignLimits.linkExpiryDays.min, { error: "outOfRange" })
    .max(campaignLimits.linkExpiryDays.max, { error: "outOfRange" }),
  // HTML checkboxes send "on" when ticked and nothing otherwise.
  allowDownload: z
    .literal("on", { error: "invalidChoice" })
    .optional()
    .transform((value) => value === "on"),
  feedbackBeforeDownload: z
    .literal("on", { error: "invalidChoice" })
    .optional()
    .transform((value) => value === "on"),
  playLimit: playLimitField(),
});
export type CampaignSettings = z.infer<typeof campaignSettingsSchema>;

/** A play limit from a form: blank is no limit. */
export function playLimitField() {
  return z
    .string()
    .optional()
    .transform((value, ctx) => {
      const parsed = parsePlayLimit(value);
      if (parsed === null) {
        ctx.addIssue({ code: "custom", message: "outOfRange" });
        return z.NEVER;
      }
      return parsed.value;
    });
}

/** What the artist sets for one recipient's listening link. */
export const recipientAccessSchema = z.object({
  allowDownload: z
    .literal("on", { error: "invalidChoice" })
    .optional()
    .transform((value) => value === "on"),
  playLimit: playLimitField(),
});
export type RecipientAccess = z.infer<typeof recipientAccessSchema>;

/** The shared message: a one-line subject and a plain-text body with merge fields. */
export const campaignTemplateSchema = z.object({
  subject: requiredText(campaignLimits.subject),
  body: requiredText(campaignLimits.body),
});
export type CampaignTemplate = z.infer<typeof campaignTemplateSchema>;

/** A personal message may omit a subject on assisted channels. */
export const messageTextSchema = z.object({
  subject: z
    .string()
    .max(campaignLimits.subject, { error: "tooLong" })
    .transform((value) => value.trim() || null),
  body: requiredText(campaignLimits.body),
});
export type MessageText = z.infer<typeof messageTextSchema>;

/** Why a contact cannot be added to a campaign. */
export type RecipientBlock =
  | "no_email"
  /** The contact opted out on some channel; it applies to every channel. */
  | "opted_out"
  | "do_not_contact"
  | "already_added"
  /** PROJECT_CONTEXT §5: never send the same track twice to the same person. */
  | "already_received_track";

export function recipientBlock(candidate: {
  email: string | null;
  optedOut: boolean;
  doNotContact: boolean;
  alreadyAdded: boolean;
  receivedTrack: boolean;
}): RecipientBlock | null {
  if (candidate.alreadyAdded) return "already_added";
  if (candidate.optedOut) return "opted_out";
  if (candidate.doNotContact) return "do_not_contact";
  if (candidate.receivedTrack) return "already_received_track";
  if (candidate.email === null) return "no_email";
  return null;
}

/** Fields of the preset form, in form order. */
export const PRESET_FIELDS = [
  "name",
  "listName",
  "channelAccountId",
  "subject",
  "body",
  "linkExpiryDays",
  "allowDownload",
  "autoDraftOnNewTrack",
] as const;

const checkbox = z
  .literal("on", { error: "invalidChoice" })
  .optional()
  .transform((value) => value === "on");

/**
 * A campaign preset: everything a campaign needs except the track. Without a
 * list, the artist picks recipients each time.
 */
export const campaignPresetSchema = z.object({
  name: requiredText(campaignLimits.name),
  listName: z.string().max(50, { error: "tooLong" }).optional(),
  channelAccountId: z.uuid({ error: "invalidChoice" }),
  subject: requiredText(campaignLimits.subject),
  body: requiredText(campaignLimits.body),
  linkExpiryDays: campaignSettingsSchema.shape.linkExpiryDays,
  allowDownload: checkbox,
  autoDraftOnNewTrack: checkbox,
});
export type CampaignPresetInput = z.infer<typeof campaignPresetSchema>;
