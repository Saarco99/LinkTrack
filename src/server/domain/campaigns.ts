import { z } from "zod";
import { parseSubjectValue, type CampaignSubject } from "./campaign-subject";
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
 * Campaign settings. The mail account is left out only while the workspace has
 * none, for a campaign sent by hand; `createCampaign` checks that.
 */
export const campaignSettingsSchema = z.object({
  name: requiredText(campaignLimits.name),
  /** A track, or a release written as `release:<id>` (campaign-subject.ts). */
  trackId: z
    .string({ error: "invalidChoice" })
    .refine((value) => parseSubjectValue(value) !== null, { error: "invalidChoice" }),
  channelAccountId: z
    .uuid({ error: "invalidChoice" })
    .optional()
    .transform((value) => value ?? null),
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
export interface CampaignTemplate extends z.infer<typeof campaignTemplateSchema> {
  channels?: ChannelTexts;
}

/** A personal message may omit a subject on assisted channels. */
export const messageTextSchema = z.object({
  subject: z
    .string()
    .max(campaignLimits.subject, { error: "tooLong" })
    .transform((value) => value.trim() || null),
  body: requiredText(campaignLimits.body),
});
export type MessageText = z.infer<typeof messageTextSchema>;

/** The channels a campaign can reach a contact on, in the default order of preference. */
export const RECIPIENT_CHANNELS = [
  "email",
  "soundcloud",
  "trackstack",
  "instagram",
  "whatsapp",
] as const;
export type RecipientChannel = (typeof RECIPIENT_CHANNELS)[number];

/** The bodies of the channels that have one of their own. The others get the shared body. */
export type ChannelTexts = Partial<Record<RecipientChannel, string>>;
/** As the message step sends them; each follows the rules of the shared body. */
export const channelTextsSchema = z.partialRecord(
  z.enum(RECIPIENT_CHANNELS),
  requiredText(campaignLimits.body),
);

/**
 * The texts of single channels from the message form, as they were typed. None
 * were sent: no channel has one. An error is named after its channel.
 */
export function readChannelTexts(
  raw: unknown,
): { ok: true; texts: ChannelTexts } | { ok: false; errors: Record<string, string> } {
  if (raw === null || raw === undefined) return { ok: true, texts: {} };
  let sent: unknown;
  try {
    sent = typeof raw === "string" ? JSON.parse(raw) : undefined;
  } catch {
    sent = undefined;
  }
  const parsed = channelTextsSchema.safeParse(sent);
  if (parsed.success) {
    const typed = sent as ChannelTexts;
    const channels = RECIPIENT_CHANNELS.filter((channel) => parsed.data[channel] !== undefined);
    return {
      ok: true,
      texts: Object.fromEntries(channels.map((channel) => [channel, typed[channel]])),
    };
  }
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const [channel] = issue.path;
    if (typeof channel === "string") errors[channel] ??= issue.message;
  }
  return { ok: false, errors: Object.keys(errors).length > 0 ? errors : { body: "invalid" } };
}

/** Why a contact cannot be added to a campaign on any channel. */
export type RecipientBlock =
  /** The contact opted out on some channel; it applies to every channel. */
  | "opted_out"
  | "do_not_contact"
  /** No email address, SoundCloud profile, Trackstack inbox, Instagram handle or WhatsApp number. */
  | "no_channel"
  /** Every channel the contact can be reached on is already in the campaign. */
  | "already_added"
  /** Email is their only way in, and an earlier email showed the address does not exist. */
  | "email_bounced"
  /** Email is their only way in, and the artist has not connected an email account. */
  | "no_email_account";

/**
 * Whether one channel of a contact can be ticked in the recipient picker.
 * `address_bounced`: an earlier email came back because the address does
 * not exist (a hard bounce), so LinkTrack does not email it again until the
 * artist changes it. Other bounces (a full mailbox, a block) only warn.
 * `no_account`: email, while the artist has no account to send it from.
 */
export type ChannelStatus =
  "available" | "no_address" | "already_added" | "address_bounced" | "no_account";

export interface RecipientChannelCandidate {
  email: string | null;
  /** The email address does not exist: an earlier email to it bounced. */
  emailBounced?: boolean;
  /** The workspace has no email account to send from. */
  noEmailAccount?: boolean;
  soundcloudUrl: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
  /** Channels this contact already has in the campaign. */
  addedChannels: readonly RecipientChannel[];
}

/** What the picker shows for each channel of a contact, in the default order. */
export function channelStatuses(
  candidate: RecipientChannelCandidate,
): Record<RecipientChannel, ChannelStatus> {
  const addresses: Record<RecipientChannel, string | null> = {
    email: candidate.email,
    soundcloud: candidate.soundcloudUrl,
    trackstack: candidate.trackstackInboxUrl,
    instagram: candidate.instagramHandle,
    whatsapp: candidate.whatsappNumber,
  };
  const statusOf = (channel: RecipientChannel): ChannelStatus => {
    if (candidate.addedChannels.includes(channel)) return "already_added";
    if (!addresses[channel]) return "no_address";
    if (channel !== "email") return "available";
    if (candidate.emailBounced) return "address_bounced";
    return candidate.noEmailAccount ? "no_account" : "available";
  };
  return {
    email: statusOf("email"),
    soundcloud: statusOf("soundcloud"),
    trackstack: statusOf("trackstack"),
    instagram: statusOf("instagram"),
    whatsapp: statusOf("whatsapp"),
  };
}

/**
 * The channel ticked when the artist picks a contact: the contact's preferred
 * channel when it can be used, else email, else SoundCloud, else Trackstack,
 * else Instagram, else WhatsApp.
 */
export function defaultChannel(
  statuses: Record<RecipientChannel, ChannelStatus>,
  preferred: RecipientChannel | null = null,
): RecipientChannel | null {
  if (preferred !== null && statuses[preferred] === "available") return preferred;
  return RECIPIENT_CHANNELS.find((channel) => statuses[channel] === "available") ?? null;
}

export function recipientBlock(candidate: {
  optedOut: boolean;
  doNotContact: boolean;
  statuses: Record<RecipientChannel, ChannelStatus>;
}): RecipientBlock | null {
  const values = Object.values(candidate.statuses);
  if (candidate.optedOut) return "opted_out";
  if (candidate.doNotContact) return "do_not_contact";
  if (values.every((status) => status === "no_address")) return "no_channel";
  if (values.includes("available")) return null;
  if (values.includes("already_added")) return "already_added";
  if (candidate.statuses.email === "address_bounced") return "email_bounced";
  return candidate.statuses.email === "no_account" ? "no_email_account" : "already_added";
}

/** One earlier message of the same track to a contact, approved or sent. */
export interface TrackDelivery {
  channel: RecipientChannel;
  /** Null while it waits to go out (approved, queued or waiting to be sent by hand). */
  sentAt: Date | null;
}

/**
 * The warning shown when a contact already got this track (maintainer
 * decision, 2026-12-17: warn, never block). The latest sent message wins;
 * without one, a message still on its way.
 */
export function receivedTrackWarning(deliveries: readonly TrackDelivery[]): TrackDelivery | null {
  let latest: TrackDelivery | null = null;
  for (const delivery of deliveries) {
    if (latest === null) latest = delivery;
    else if (delivery.sentAt !== null) {
      if (latest.sentAt === null || delivery.sentAt > latest.sentAt) latest = delivery;
    }
  }
  return latest;
}

/** An earlier message, and whether it had all of what this campaign sends. */
export interface ReceivedDelivery extends TrackDelivery {
  /** False when it had only some of the release's tracks. */
  whole: boolean;
}

/** What the contact already has: this track, this release, or a track of this release. */
export type ReceivedWarning = TrackDelivery & { what: "track" | "release" | "release_track" };

/** The whole release says more than one of its tracks, so it wins over a later single track. */
export function receivedSubjectWarning(
  subject: CampaignSubject,
  deliveries: readonly ReceivedDelivery[],
): ReceivedWarning | null {
  const pick = (whole: boolean) =>
    receivedTrackWarning(
      deliveries
        .filter((delivery) => delivery.whole === whole)
        .map(({ channel, sentAt }) => ({ channel, sentAt })),
    );
  const all = pick(true);
  if (all) return { ...all, what: subject.releaseId === undefined ? "track" : "release" };
  const some = pick(false);
  return some ? { ...some, what: "release_track" } : null;
}

/** One ticked channel of one contact, as the picker submits it: `<contactId>:<channel>`. */
export const recipientPickSchema = z
  .string()
  .max(80)
  .transform((value, ctx) => {
    const [contactId = "", channel = "", ...rest] = value.split(":");
    const parsedId = z.uuid().safeParse(contactId);
    const parsedChannel = z.enum(RECIPIENT_CHANNELS).safeParse(channel);
    if (rest.length > 0 || !parsedId.success || !parsedChannel.success) {
      ctx.addIssue({ code: "custom", message: "invalidChoice" });
      return z.NEVER;
    }
    return { contactId: parsedId.data, channel: parsedChannel.data };
  });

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
 * list, the artist picks recipients each time; without a mail account, its
 * campaigns use the workspace's first one, or go out by hand while there is none.
 */
export const campaignPresetSchema = z.object({
  name: requiredText(campaignLimits.name),
  listName: z.string().max(50, { error: "tooLong" }).optional(),
  channelAccountId: campaignSettingsSchema.shape.channelAccountId,
  subject: requiredText(campaignLimits.subject),
  body: requiredText(campaignLimits.body),
  linkExpiryDays: campaignSettingsSchema.shape.linkExpiryDays,
  allowDownload: checkbox,
  autoDraftOnNewTrack: checkbox,
});
export type CampaignPresetInput = z.infer<typeof campaignPresetSchema>;

type CampaignStatus = "draft" | "active" | "completed" | "cancelled";

/**
 * What the artist reads: `waiting` is for messages they send themselves, and
 * `partly` for a campaign with more to send or approve after the first went out.
 */
export type CampaignDisplayStatus = CampaignStatus | "waiting" | "partly";

const GOING_OUT_STATES = ["approved", "queued", "sending"] as const;

/**
 * The status the artist sees, from where the campaign's first messages are.
 * The stored status only says whether the artist cancelled it; nothing moves
 * it on when messages go out, so a sent campaign would read "Draft".
 */
export function campaignDisplayStatus(
  stored: CampaignStatus,
  states: Partial<Record<string, number>>,
): CampaignDisplayStatus {
  if (stored === "cancelled") return "cancelled";
  const total = (list: readonly string[]) =>
    list.reduce((sum, state) => sum + (states[state] ?? 0), 0);
  // LinkTrack is at work: that comes before what waits for the artist.
  if (total(GOING_OUT_STATES) > 0) return "active";
  const left = total(["awaiting_manual", "draft"]);
  if (total(["sent"]) > 0) return left > 0 ? "partly" : "completed";
  if (total(["awaiting_manual"]) > 0) return "waiting";
  // Every message failed: nothing is left to do, and Sent shows what went wrong.
  return left === 0 && total(["failed"]) > 0 ? "completed" : "draft";
}
