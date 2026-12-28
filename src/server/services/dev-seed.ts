import { and, eq, gte } from "drizzle-orm";
import { env } from "@/lib/env";
import { getAuth } from "@/server/auth/auth";
import { generatePassword, hashPassword } from "@/server/auth/password";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  message,
  messageTransition,
  track,
} from "@/server/db/schema";
import { artistProfileInputSchema } from "@/server/domain/artist-profile";
import { parseSubjectValue } from "@/server/domain/campaign-subject";
import {
  campaignSettingsSchema,
  campaignTemplateSchema,
  type RecipientChannel,
} from "@/server/domain/campaigns";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import {
  SEED_ARTIST,
  SEED_CAMPAIGN,
  SEED_CAMPAIGN_TRACK,
  SEED_CONTACTS,
  SEED_RECIPIENTS,
  SEED_STORY_DAYS,
  SEED_TRACKS,
  SEED_USER_AGENTS,
  seedRefusal,
  visitBeacons,
  type SeedContactKey,
  type SeedRefusal,
  type SeedVisit,
} from "@/server/domain/dev-seed";
import { emailAccountInputSchema, EMAIL_ACCOUNT_DEFAULTS } from "@/server/domain/email-account";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { parseAssetLink } from "@/server/domain/track-assets";
import { trackInputSchema } from "@/server/domain/tracks";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { issueAssistedCopy, markAssistedSent } from "@/server/repositories/assisted-queue";
import {
  addRecipientChannels,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "@/server/repositories/campaigns";
import { saveEmailAccount } from "@/server/repositories/channel-accounts";
import { createContact } from "@/server/repositories/contacts";
import { insertTrackAsset } from "@/server/repositories/track-assets";
import { createTrack } from "@/server/repositories/tracks";
import { acceptBeacon, openListenLink, submitFeedback } from "./listening";
import { countUsers, currentSignUpDecision, getActiveMembership } from "./workspaces";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export type DevSeedFailure =
  | SeedRefusal
  /** The database already has an account: the seed only fills an empty one. */
  | "not_empty"
  /** OWNER_EMAIL names another address, so the seed account may not sign up. */
  | "signup_closed";

export interface DevSeedSummary {
  email: string;
  /** Shown once by the command; never stored in plain text or logged. */
  password: string;
  workspaceId: string;
  tracks: number;
  contacts: number;
  messages: Record<"draft" | "approved" | "sent", number>;
  visits: number;
}

export type DevSeedResult =
  { ok: true; summary: DevSeedSummary } | { ok: false; error: DevSeedFailure };

export interface DevSeedOptions {
  /** Defaults to NODE_ENV from the environment. */
  nodeEnv?: string;
  /** Defaults to APP_URL from the environment. */
  appUrl?: string;
  now?: Date;
}

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`seed: ${what} is missing`);
  return value;
}

function parsed<T>(
  result: { success: true; data: T } | { success: false; error: unknown },
  what: string,
): T {
  if (!result.success) throw new Error(`seed: the ${what} did not pass validation`);
  return result.data;
}

/**
 * The account as sign-up makes it, through Better Auth's own adapter so its
 * hooks run: the sign-up rule first, then the new workspace. The sign-up
 * endpoint is not used because it emails a confirmation link when the
 * instance has a mailer; the address is on example.com and counts as
 * confirmed instead.
 */
async function createSeedAccount(password: string): Promise<string> {
  const context = await getAuth().$context;
  const created = await context.internalAdapter.createUser(
    { email: SEED_ARTIST.email, name: SEED_ARTIST.name, emailVerified: true },
    { method: "email-password" },
  );
  await context.internalAdapter.linkAccount({
    userId: created.id,
    providerId: "credential",
    accountId: created.id,
    password: await hashPassword(password),
  });
  return created.id;
}

/**
 * The SMTP settings of the dev Mailpit (docker-compose.dev.yml), and no IMAP,
 * so no reply check ever runs. The seed approves no email, so nothing goes
 * through it unless a contributor approves a draft by hand.
 */
async function createMailpitAccount(workspaceId: string, userId: string): Promise<string> {
  const input = parsed(
    emailAccountInputSchema(null).safeParse({
      fromName: SEED_ARTIST.displayName,
      fromEmail: SEED_ARTIST.email,
      smtpHost: "localhost",
      smtpPort: "1025",
      smtpSecurity: "none",
      smtpUsername: "seed",
      smtpPassword: "mailpit-accepts-any-password",
      dailyCap: String(EMAIL_ACCOUNT_DEFAULTS.dailyCap),
      paceMinSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMinSeconds),
      paceMaxSeconds: String(EMAIL_ACCOUNT_DEFAULTS.paceMaxSeconds),
    }),
    "email account",
  );
  const saved = await saveEmailAccount(workspaceId, userId, input);
  if (!saved.ok) throw new Error(`seed: the email account was refused (${saved.error})`);
  return saved.id;
}

function channelOf(entry: (typeof SEED_CONTACTS)[number]): RecipientChannel {
  if ("email" in entry) return "email";
  if ("trackstackInboxUrl" in entry) return "trackstack";
  return "instagram";
}

/**
 * One visit through the listening page's own entry points: the signed
 * session the page renders with, an open, then what was heard. The bot,
 * artist and wall-clock filters apply as for any browser.
 */
async function visit(
  token: string,
  at: Date,
  entry: SeedVisit,
  durationMs: number,
): Promise<string> {
  const link = required(await openListenLink(token, at), "open listening link");
  const sid = signListenSession(link.id, at);
  const headers = new Headers({
    "user-agent": entry.mobile ? SEED_USER_AGENTS.mobile : SEED_USER_AGENTS.desktop,
  });
  const beacons = visitBeacons(entry, durationMs);
  const opened = await acceptBeacon({
    token,
    body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
    headers,
    now: at,
  });
  if (opened !== "recorded") throw new Error("seed: the listening page did not record the open");
  if (beacons.listenedMs > 0) {
    const played = await acceptBeacon({
      token,
      body: {
        sid,
        visible: true,
        events: beacons.events,
        listenedMs: beacons.listenedMs,
        heard: beacons.heard,
      },
      headers,
      now: new Date(at.getTime() + beacons.listenedMs + 1_000),
    });
    if (played !== "recorded") throw new Error("seed: the listening page did not record the play");
  }
  return sid;
}

/**
 * Repositories stamp new rows with the database clock, while the story is
 * told days in the past. The rows the seed just wrote with that clock move to
 * the story's first moment, so timelines read in order (created, approved,
 * sent, opened). Only this workspace's rows from this run are touched, and
 * only their creation time.
 */
async function backdateCreation(workspaceId: string, from: Date, to: Date): Promise<void> {
  await db().transaction(async (tx) => {
    for (const table of [track, contact, campaign, campaignRecipient, listenLink, message]) {
      await tx
        .update(table)
        .set({ createdAt: to })
        .where(and(eq(table.workspaceId, workspaceId), gte(table.createdAt, from)));
    }
    await tx
      .update(messageTransition)
      .set({ createdAt: to })
      .where(
        and(eq(messageTransition.workspaceId, workspaceId), gte(messageTransition.createdAt, from)),
      );
  });
}

/** Feedback rows also take the database clock; this one moves to when it was given. */
async function stampFeedback(workspaceId: string, listenLinkId: string, at: Date): Promise<void> {
  await db()
    .update(feedback)
    .set({ createdAt: at, updatedAt: at })
    .where(and(eq(feedback.workspaceId, workspaceId), eq(feedback.listenLinkId, listenLinkId)));
}

/**
 * Fills an empty development database (see `domain/dev-seed.ts`). It sends
 * nothing and contacts nobody: email stays in draft, Trackstack and Instagram
 * messages are marked as sent by hand, and listening happens through the
 * listening page's services, never over the network. It refuses in
 * production, for an app address that is not on this computer, and on a
 * database that already has an account; a run that
 * fails part way leaves its rows, so start again from a fresh database.
 */
export async function seedDevelopmentDatabase(
  options: DevSeedOptions = {},
): Promise<DevSeedResult> {
  const refusal = seedRefusal({
    nodeEnv: options.nodeEnv ?? env().NODE_ENV,
    appUrl: options.appUrl ?? env().APP_URL,
  });
  if (refusal) return { ok: false, error: refusal };
  if ((await countUsers()) > 0) return { ok: false, error: "not_empty" };
  if (!(await currentSignUpDecision(SEED_ARTIST.email)).allowed) {
    return { ok: false, error: "signup_closed" };
  }

  const now = options.now ?? new Date();
  const storyStart = new Date(now.getTime() - SEED_STORY_DAYS * DAY_MS);
  const at = (msAfterStart: number) => new Date(storyStart.getTime() + msAfterStart);

  const password = generatePassword();
  const userId = await createSeedAccount(password);
  const workspaceId = required(await getActiveMembership(userId), "workspace").workspaceId;

  await saveArtistProfile(
    workspaceId,
    parsed(
      artistProfileInputSchema.safeParse({
        displayName: SEED_ARTIST.displayName,
        signature: SEED_ARTIST.signature,
      }),
      "artist profile",
    ),
  );
  const accountId = await createMailpitAccount(workspaceId, userId);

  const trackIds = new Map<string, { id: string; durationMs: number }>();
  for (const entry of SEED_TRACKS) {
    const { key, ...fields } = entry;
    const input = parsed(trackInputSchema.safeParse(fields), `track ${key}`);
    const { id } = await createTrack(workspaceId, input);
    trackIds.set(key, { id, durationMs: required(input.durationSeconds, "duration") * 1000 });
  }

  const contactIds = new Map<SeedContactKey, string>();
  for (const entry of SEED_CONTACTS) {
    const { key, ...fields } = entry;
    const input = parseContactInput(fields);
    if (!input.ok) throw new Error(`seed: contact ${key} did not pass validation`);
    const saved = await createContact(workspaceId, input.contact);
    if (!saved.ok) throw new Error(`seed: contact ${key} was refused (${saved.error})`);
    contactIds.set(key, saved.id);
  }

  const campaignTrack = required(trackIds.get(SEED_CAMPAIGN_TRACK), "campaign track");
  // Only a track that plays can be sent. The link is made up, so its page shows
  // a player without sound until a contributor uploads a file.
  const stream = parseAssetLink(
    "https://www.dropbox.com/scl/fi/example/night-drive.wav?rlkey=seed",
  );
  if (!stream.ok) throw new Error(`seed: the stream link was refused (${stream.error})`);
  await insertTrackAsset(workspaceId, campaignTrack.id, {
    kind: stream.link.kind,
    purpose: "stream",
    url: stream.link.url,
    display: stream.link.display,
  });
  const settings = parsed(
    campaignSettingsSchema.safeParse({
      name: SEED_CAMPAIGN.name,
      trackId: campaignTrack.id,
      channelAccountId: accountId,
      linkExpiryDays: SEED_CAMPAIGN.linkExpiryDays,
    }),
    "campaign",
  );
  const { trackId, ...campaignFields } = settings;
  const subject = required(parseSubjectValue(trackId), "campaign subject");
  const created = await createCampaign(workspaceId, { ...campaignFields, ...subject }, userId);
  if (!created.ok) throw new Error(`seed: the campaign was refused (${created.field})`);
  const campaignId = created.id;
  const template = await saveCampaignTemplate(
    workspaceId,
    campaignId,
    parsed(
      campaignTemplateSchema.safeParse({
        subject: SEED_CAMPAIGN.subject,
        body: SEED_CAMPAIGN.body,
      }),
      "message",
    ),
  );
  if (!template.ok) throw new Error(`seed: the message was refused (${template.error})`);

  const picks = SEED_RECIPIENTS.map((recipient) => {
    const entry = required(
      SEED_CONTACTS.find((candidate) => candidate.key === recipient.contactKey),
      `contact ${recipient.contactKey}`,
    );
    return {
      contactId: required(contactIds.get(recipient.contactKey), `contact ${entry.key}`),
      channel: channelOf(entry),
    };
  });
  const added = await addRecipientChannels(workspaceId, campaignId, picks, userId);
  if (added.added !== picks.length) throw new Error("seed: not every recipient was added");

  const rows = await listCampaignRecipients(workspaceId, campaignId);
  const messageOf = (key: SeedContactKey) =>
    required(
      rows.find((row) => row.contactId === contactIds.get(key)),
      `message for ${key}`,
    ).messageId;

  const toApprove = SEED_RECIPIENTS.filter((recipient) => recipient.outcome !== "draft");
  const approved = await approveMessages(
    workspaceId,
    campaignId,
    toApprove.map((recipient) => messageOf(recipient.contactKey)),
    userId,
    { now: at(20 * MINUTE_MS) },
  );
  if (approved.approved !== toApprove.length)
    throw new Error("seed: not every message was approved");

  let visits = 0;
  let sentIndex = 0;
  for (const recipient of SEED_RECIPIENTS) {
    if (recipient.outcome !== "sent") continue;
    const messageId = messageOf(recipient.contactKey);
    const sentAt = at(30 * MINUTE_MS + sentIndex * 5 * MINUTE_MS);
    sentIndex += 1;
    const copy = await issueAssistedCopy(
      workspaceId,
      messageId,
      new Date(sentAt.getTime() - MINUTE_MS),
    );
    if (!copy.ok) throw new Error(`seed: the message could not be copied (${copy.error})`);
    const sent = await markAssistedSent(workspaceId, messageId, userId, sentAt);
    if (!sent.ok) throw new Error(`seed: the message could not be marked as sent (${sent.error})`);

    let sid: string | null = null;
    for (const entry of recipient.visits) {
      const visitAt = new Date(sentAt.getTime() + entry.afterHours * HOUR_MS);
      sid = await visit(copy.token, visitAt, entry, campaignTrack.durationMs);
      visits += 1;
    }
    if (recipient.feedback) {
      const { afterHours, ...answers } = recipient.feedback;
      const answeredAt = new Date(sentAt.getTime() + afterHours * HOUR_MS);
      const saved = await submitFeedback({
        token: copy.token,
        feedback: parsed(feedbackInputSchema.safeParse(answers), "feedback"),
        signedSessionId: sid,
        headers: new Headers({ "user-agent": SEED_USER_AGENTS.desktop }),
        now: answeredAt,
      });
      if (!saved.ok) throw new Error(`seed: the feedback was refused (${saved.error})`);
      const link = required(await openListenLink(copy.token, answeredAt), "listening link");
      await stampFeedback(workspaceId, link.id, answeredAt);
    }
  }

  // An hour of margin covers any drift between this clock and the database's.
  await backdateCreation(workspaceId, new Date(now.getTime() - HOUR_MS), storyStart);

  const count = (outcome: "draft" | "approved" | "sent") =>
    SEED_RECIPIENTS.filter((recipient) => recipient.outcome === outcome).length;
  return {
    ok: true,
    summary: {
      email: SEED_ARTIST.email,
      password,
      workspaceId,
      tracks: SEED_TRACKS.length,
      contacts: SEED_CONTACTS.length,
      messages: { draft: count("draft"), approved: count("approved"), sent: count("sent") },
      visits,
    },
  };
}
