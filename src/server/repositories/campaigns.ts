import "server-only";
import {
  and,
  arrayContains,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { pageWindow, type PageWindow } from "@/lib/pages";
import { wordsPrint } from "@/server/crypto/message-words";
import { db } from "@/server/db/client";
import { inGroups } from "@/server/db/groups";
import {
  artistProfile,
  campaign,
  campaignRecipient,
  campaignStatus,
  channelAccount,
  channelAccountStatus,
  contact,
  listenLink,
  message,
  messageTransition,
  release,
  releaseTrack,
  reply,
  track,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import type { BounceReason } from "@/server/domain/bounces";
import type { PickablePerson } from "@/server/domain/campaign-recipients";
import { mayBeAutomaticDraft, type StartSettings } from "@/server/domain/campaign-start";
import { subjectOf, type CampaignSubject } from "@/server/domain/campaign-subject";
import {
  campaignDisplayStatus,
  type CampaignDisplayStatus,
  channelStatuses,
  defaultChannel,
  receivedSubjectWarning,
  recipientBlock,
  type ReceivedDelivery,
  type ReceivedWarning,
  RECIPIENT_CHANNELS,
  type RecipientChannel,
  type CampaignSettings,
  type CampaignTemplate,
  type ChannelTexts,
  type MessageText,
  type RecipientAccess,
} from "@/server/domain/campaigns";
import {
  renderForStorage,
  type MergeData,
  type MessageTemplate,
  type StorageRenderResult,
  type ValueField,
} from "@/server/domain/merge-fields";
import { isOneOf } from "@/server/domain/message-compose";
import { keptReason, templateForChannel, type KeptReason } from "@/server/domain/message-preview";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import type { PageChoice } from "@/server/domain/page-versions";
import { sendAfter } from "@/server/domain/send-time";
import {
  canRemoveRecipient,
  deliveryModeOf,
  type MessageState,
} from "@/server/domain/message-state";
import { thanksMayGo } from "@/server/domain/release-day";
import { workspaceOptOutLine } from "@/server/services/opt-out-line";
import {
  findBlockedAddresses,
  findNotContactable,
  type AddressBlock,
  type NotContactableReason,
} from "@/server/services/suppression";
import { firstAccountId } from "./channel-accounts";
import { copiedBefore } from "./assisted-queue";
import { addressBounced } from "./bounces";
import { followUpStillWanted } from "./follow-ups";
import { insertDrafts, type NewDraft } from "./campaign-drafts";
import { moveWaitingEmails } from "./message-address";
import { applyMessageTransition, applyMessageTransitions, type Executor } from "./messages";
import { pageChoiceOf } from "./page-versions";
import { numberSearch } from "./number-search";
import { hasSoundCloudLinkSql, trackHasSoundCloudLink } from "./track-assets";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";
import { containsPattern, matchesWords } from "./contains";
import { listSilentTracks, trackIsReady } from "./releases";

const otherReleaseTrack = alias(releaseTrack, "other_release_track");

export type CampaignStatus = (typeof campaignStatus.enumValues)[number];

export interface CampaignSummary {
  id: string;
  name: string;
  status: CampaignDisplayStatus;
  /** The track's title, or the release's. */
  trackTitle: string;
  trackVersion: string | null;
  isRelease: boolean;
  createdAt: Date;
  recipients: number;
  states: Partial<Record<MessageState, number>>;
  isSample: boolean;
}

export interface CampaignDetails {
  id: string;
  name: string;
  timeZone: string;
  status: CampaignStatus;
  /** Null when the campaign sends a release. */
  trackId: string | null;
  releaseId: string | null;
  /** The track's title, or the release's. */
  trackTitle: string;
  trackVersion: string | null;
  /** The track has a SoundCloud link, so `{{soundcloud_link}}` can be used. */
  trackHasSoundCloudLink: boolean;
  channelAccountId: string | null;
  accountLabel: string | null;
  accountFromName: string | null;
  accountFromEmail: string | null;
  accountListUnsubscribeHeader: boolean | null;
  accountNewlyConnected: boolean;
  /** Null without an account. `error` pauses sending until the settings are fixed. */
  accountStatus: (typeof channelAccountStatus.enumValues)[number] | null;
  accountLastError: string | null;
  accountPace: { minSeconds: number; maxSeconds: number; dailyCap: number } | null;
  linkExpiryDays: number;
  allowDownload: boolean;
  feedbackBeforeDownload: boolean;
  playLimit: number | null;
  subjectTemplate: string | null;
  bodyTemplate: string;
  channelTexts: ChannelTexts;
  createdAt: Date;
  /** The workspace's postal address for the opt-out footer, when set. */
  mailingAddress: string | null;
  /** The workspace's validated opt-out wording with its link placeholder, or null when turned off. */
  optOutLine: string | null;
  /** Fictional demo campaign: shown read-only, never changed or sent. */
  isSample: boolean;
  /** The track's "It's out" thank-you (release day). */
  releaseThanks: boolean;
  /** When the track came out; null while it is not out (or the campaign sends a release). */
  trackReleasedAt: Date | null;
}

export interface TrackChoice {
  id: string;
  title: string;
  version: string | null;
  /** See `trackIsReady`: otherwise the listening page has nothing to play. */
  ready: boolean;
}

export interface AccountChoice {
  id: string;
  label: string;
  fromEmail: string;
  status: (typeof channelAccountStatus.enumValues)[number];
}

export interface CampaignRecipientView {
  recipientId: string;
  contactId: string | null;
  name: string;
  /** The contact's nickname, which decides how their page greets them. */
  alias: string | null;
  channel: RecipientChannel;
  toAddress: string | null;
  messageId: string;
  kind: "initial" | "follow_up";
  state: MessageState;
  subject: string | null;
  body: string | null;
  errorCode: string | null;
  sentAt: Date | null;
  /** A queued email waits until then: the end of its delay (or a morning, for one approved while the app offered that). */
  sendAfter: Date | null;
  /** "Send later": how long after its approval the email may go; null without a delay. */
  sendDelayMinutes: number | null;
  approvedAt: Date | null;
  /** The contact's role; null when erased. It picks their page, unless `pageChoice` does. */
  role: ContactRole | null;
  pageChoice: PageChoice;
  followUpAt: Date | null;
  firstViewedAt: Date | null;
  followUpExists: boolean;
  /** None of their messages may have gone out, so they can leave the campaign. */
  removable: boolean;
  /** The latest reply, detected in the inbox or logged by hand. */
  reply: { receivedAt: Date; snippet: string | null; source: "imap" | "manual" } | null;
  /** They answered this message or another one of the campaign. */
  replied: boolean;
  /** Set when the contact opted out or is marked do-not-contact: nothing more goes out. */
  notContactable: NotContactableReason | null;
  /** The contact is fine, but the address on this message belongs to someone who is not. */
  addressBlock: AddressBlock | null;
  /** The email came back undelivered (ADR-0003 §4: tracked apart from the state). */
  bounce: { at: Date; reason: BounceReason } | null;
  /**
   * An email draft to an address that an earlier email showed does not
   * exist: it is not approved or sent until the artist changes the address.
   */
  addressBounced: boolean;
  /** The recipient's listening link: what it allows, and how often it was played. */
  access: { allowDownload: boolean; playLimit: number | null; plays: number } | null;
}

/** One contact on the people step: what decides who can be picked, and where they can be reached. */
export interface RecipientCandidate extends PickablePerson {
  soundcloudUrl: string | null;
  trackstackInboxUrl: string | null;
  /** "Tell me when they listen". */
  hasBell: boolean;
}

/** States in which a message has left, or will leave, without further approval. */
const COMMITTED_STATES: MessageState[] = [
  "approved",
  "queued",
  "sending",
  "sent",
  "awaiting_manual",
];

/** Initial-message counts by state, per campaign. */
async function initialStateCounts(workspaceId: string, campaignIds: string[]) {
  return db()
    .select({ campaignId: campaignRecipient.campaignId, state: message.state, total: count() })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.kind, "initial"),
        inArray(campaignRecipient.campaignId, campaignIds),
      ),
    )
    .groupBy(campaignRecipient.campaignId, message.state);
}

/** What the campaign header shows: the status and how far it is. */
export async function getCampaignProgress(
  workspaceId: string,
  campaignId: string,
  stored: CampaignStatus,
): Promise<{ status: CampaignDisplayStatus; recipients: number; drafts: number }> {
  const counts = await initialStateCounts(workspaceId, [campaignId]);
  const states: Partial<Record<MessageState, number>> = Object.fromEntries(
    counts.map((entry) => [entry.state, entry.total]),
  );
  return {
    status: campaignDisplayStatus(stored, states),
    recipients: counts.reduce((sum, entry) => sum + entry.total, 0),
    drafts: states.draft ?? 0,
  };
}

export const CAMPAIGNS_PAGE_SIZE = 25;

export async function listCampaigns(
  workspaceId: string,
  options: { query?: string; page?: number } = {},
): Promise<{ campaigns: CampaignSummary[]; pages: PageWindow }> {
  const database = db();
  const listed = and(
    eq(campaign.workspaceId, workspaceId),
    isNull(campaign.archivedAt),
    ...matchesWords(options.query, [campaign.name, subjectTitle, track.version]),
  );
  const [counted] = await database
    .select({ total: count() })
    .from(campaign)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .where(listed);
  const pages = pageWindow(counted?.total ?? 0, options.page ?? 1, CAMPAIGNS_PAGE_SIZE);
  const campaigns = await database
    .select({
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      trackTitle: subjectTitle,
      trackVersion: track.version,
      isRelease: sql<boolean>`${campaign.releaseId} is not null`,
      createdAt: campaign.createdAt,
      isSample: campaign.isSample,
    })
    .from(campaign)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .where(listed)
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(CAMPAIGNS_PAGE_SIZE)
    .offset(pages.offset);
  if (campaigns.length === 0) return { campaigns: [], pages };

  const counts = await initialStateCounts(
    workspaceId,
    campaigns.map((row) => row.id),
  );

  const summaries = campaigns.map((row) => {
    const states: Partial<Record<MessageState, number>> = {};
    let recipients = 0;
    for (const entry of counts) {
      if (entry.campaignId !== row.id) continue;
      states[entry.state] = entry.total;
      recipients += entry.total;
    }
    return { ...row, status: campaignDisplayStatus(row.status, states), recipients, states };
  });
  return { campaigns: summaries, pages };
}

export async function getCampaign(
  workspaceId: string,
  campaignId: string,
): Promise<CampaignDetails | null> {
  const [row] = await db()
    .select({
      id: campaign.id,
      name: campaign.name,
      timeZone: workspace.timezone,
      status: campaign.status,
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      trackTitle: subjectTitle,
      trackVersion: track.version,
      trackHasSoundCloudLink: hasSoundCloudLinkSql(campaign.workspaceId, campaign.trackId),
      channelAccountId: campaign.channelAccountId,
      accountLabel: channelAccount.label,
      accountFromName: channelAccount.fromName,
      accountFromEmail: channelAccount.fromEmail,
      accountListUnsubscribeHeader: channelAccount.listUnsubscribeHeader,
      accountNewlyConnected: sql<boolean>`coalesce(
        ${channelAccount.createdAt} > now() - interval '7 days',
        false
      )`,
      accountStatus: channelAccount.status,
      accountLastError: channelAccount.lastError,
      paceMinSeconds: channelAccount.paceMinSeconds,
      paceMaxSeconds: channelAccount.paceMaxSeconds,
      dailyCap: channelAccount.dailyCap,
      linkExpiryDays: campaign.linkExpiryDays,
      allowDownload: campaign.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: campaign.playLimit,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      channelTexts: campaign.channelTexts,
      createdAt: campaign.createdAt,
      mailingAddress: workspace.mailingAddress,
      optOutLine: workspace.optOutLine,
      optOutLineEnabled: workspace.optOutLineEnabled,
      isSample: campaign.isSample,
      releaseThanks: campaign.releaseThanks,
      trackReleasedAt: track.releasedAt,
    })
    .from(campaign)
    .innerJoin(workspace, eq(workspace.id, campaign.workspaceId))
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(
      channelAccount,
      and(
        eq(channelAccount.workspaceId, campaign.workspaceId),
        eq(channelAccount.id, campaign.channelAccountId),
      ),
    )
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.id, campaignId),
        isNull(campaign.archivedAt),
      ),
    );
  if (!row) return null;
  const { paceMinSeconds, paceMaxSeconds, dailyCap, optOutLine, optOutLineEnabled, ...details } =
    row;
  return {
    ...details,
    optOutLine: workspaceOptOutLine(optOutLine, optOutLineEnabled),
    accountPace:
      paceMinSeconds === null || paceMaxSeconds === null || dailyCap === null
        ? null
        : { minSeconds: paceMinSeconds, maxSeconds: paceMaxSeconds, dailyCap },
  };
}

export async function listTrackChoices(workspaceId: string): Promise<TrackChoice[]> {
  const database = db();
  return (
    database
      .select({
        id: track.id,
        title: track.title,
        version: track.version,
        ready: trackIsReady,
      })
      .from(track)
      // The sample track is for looking at only: no campaign can send it.
      .where(
        and(
          eq(track.workspaceId, workspaceId),
          isNull(track.archivedAt),
          eq(track.isSample, false),
        ),
      )
      .orderBy(asc(sql`lower(${track.title})`))
  );
}

export async function listAccountChoices(workspaceId: string): Promise<AccountChoice[]> {
  return db()
    .select({
      id: channelAccount.id,
      label: channelAccount.label,
      fromEmail: channelAccount.fromEmail,
      status: channelAccount.status,
    })
    .from(channelAccount)
    .where(eq(channelAccount.workspaceId, workspaceId))
    .orderBy(asc(channelAccount.label));
}

export interface LastCampaign extends StartSettings {
  campaignId: string;
  /** It had downloads on, but maybe nobody chose that, so they start off. */
  downloadsLeftOut: boolean;
}

/**
 * The settings of the last campaign the artist started in this workspace,
 * for the next one to start with; null before the first. One they started
 * with "Use again" or by pressing a preset counts: they saw its settings and
 * went on. Left out is what LinkTrack made by itself, so a setting nobody
 * looked at never carries over: sample data, the "It's out" thank-you, and
 * drafts that a preset made for a new track (those have no `createdBy`).
 * Such drafts from before #214 do have one. When the last campaign may be one
 * of them, its downloads are left out: off is the safe side.
 */
export async function getLastCampaignSettings(workspaceId: string): Promise<LastCampaign | null> {
  const [row] = await db()
    .select({
      campaignId: campaign.id,
      channelAccountId: campaign.channelAccountId,
      linkExpiryDays: campaign.linkExpiryDays,
      allowDownload: campaign.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: campaign.playLimit,
      name: campaign.name,
      createdAt: campaign.createdAt,
      trackCreatedAt: track.createdAt,
    })
    .from(campaign)
    .leftJoin(track, trackOfCampaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.isSample, false),
        eq(campaign.releaseThanks, false),
        isNotNull(campaign.createdBy),
      ),
    )
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(1);
  if (!row) return null;
  const { name, createdAt, trackCreatedAt, ...settings } = row;
  const downloadsLeftOut =
    settings.allowDownload && mayBeAutomaticDraft({ name, createdAt, trackCreatedAt });
  return {
    ...settings,
    allowDownload: settings.allowDownload && !downloadsLeftOut,
    downloadsLeftOut,
  };
}

export type CreateCampaignResult =
  { ok: true; id: string } | { ok: false; field: "trackId" | "channelAccountId" };

/** Whether a campaign can send it: in the workspace, not archived and not sample data. */
export async function subjectIsUsable(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
): Promise<boolean> {
  if (subject.releaseId !== undefined) {
    const [row] = await executor
      .select({ id: release.id })
      .from(release)
      .where(
        and(
          eq(release.workspaceId, workspaceId),
          eq(release.id, subject.releaseId),
          isNull(release.archivedAt),
        ),
      );
    return row !== undefined;
  }
  const [row] = await executor
    .select({ id: track.id })
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        eq(track.id, subject.trackId),
        isNull(track.archivedAt),
        eq(track.isSample, false),
      ),
    );
  return row !== undefined;
}

/**
 * Creates a draft campaign. Its track or release and its account must belong
 * to the workspace. `createdBy` is null when LinkTrack drafts it by itself,
 * so its settings are not taken for the artist's own choice.
 */
export async function createCampaign(
  workspaceId: string,
  settings: Omit<CampaignSettings, "trackId" | "feedbackBeforeDownload" | "playLimit"> &
    Partial<Pick<CampaignSettings, "feedbackBeforeDownload" | "playLimit">> &
    CampaignSubject,
  createdBy: string | null,
): Promise<CreateCampaignResult> {
  const database = db();
  if (!(await subjectIsUsable(database, workspaceId, settings))) {
    return { ok: false, field: "trackId" };
  }
  const { channelAccountId } = settings;
  if (channelAccountId === null) {
    // Without an email account the campaign is sent by hand; with one, the artist picks it.
    if ((await firstAccountId(database, workspaceId)) !== null) {
      return { ok: false, field: "channelAccountId" };
    }
  } else {
    const [accountRow] = await database
      .select({ id: channelAccount.id })
      .from(channelAccount)
      .where(
        and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, channelAccountId)),
      );
    if (!accountRow) return { ok: false, field: "channelAccountId" };
  }

  const [row] = await database
    .insert(campaign)
    .values({
      workspaceId,
      name: settings.name,
      trackId: settings.trackId ?? null,
      releaseId: settings.releaseId ?? null,
      channelAccountId,
      linkExpiryDays: settings.linkExpiryDays,
      allowDownload: settings.allowDownload,
      feedbackBeforeDownload: settings.feedbackBeforeDownload ?? false,
      playLimit: settings.playLimit ?? null,
      createdBy,
    })
    .returning({ id: campaign.id });
  if (!row) throw new Error("campaign insert returned no row");
  return { ok: true, id: row.id };
}

interface RenderContext {
  artist: MergeData["artist"];
  track: MergeData["track"];
}

/**
 * What the track fields are filled from. A release has a title only: its
 * tracks each have their own version, BPM and key, so those fields have no
 * value, and there is no one SoundCloud page to open.
 */
async function subjectForMessages(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
): Promise<MergeData["track"]> {
  if (subject.releaseId !== undefined) {
    const [row] = await executor
      .select({ title: release.title })
      .from(release)
      .where(and(eq(release.workspaceId, workspaceId), eq(release.id, subject.releaseId)));
    if (!row) throw new Error("campaign release not found");
    return { title: row.title, isRelease: true, hasSoundCloudLink: false };
  }
  const [row] = await executor
    .select({
      title: track.title,
      version: track.version,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
      highlightSeconds: track.highlightSeconds,
    })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, subject.trackId)));
  if (!row) throw new Error("campaign track not found");
  return {
    ...row,
    hasSoundCloudLink: await trackHasSoundCloudLink(workspaceId, subject.trackId, executor),
  };
}

async function renderContext(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
): Promise<RenderContext> {
  const [profile] = await executor
    .select({ displayName: artistProfile.displayName, signature: artistProfile.signature })
    .from(artistProfile)
    .where(eq(artistProfile.workspaceId, workspaceId));
  const [owner] = await executor
    .select({ name: user.name })
    .from(workspace)
    .leftJoin(
      workspaceMember,
      and(eq(workspaceMember.workspaceId, workspace.id), eq(workspaceMember.role, "owner")),
    )
    .leftJoin(user, eq(user.id, workspaceMember.userId))
    .where(eq(workspace.id, workspaceId))
    .orderBy(asc(workspaceMember.createdAt))
    .limit(1);
  return {
    artist: {
      displayName: profile?.displayName ?? owner?.name ?? "",
      signature: profile?.signature ?? null,
    },
    track: await subjectForMessages(executor, workspaceId, subject),
  };
}

function render(
  template: MessageTemplate | null,
  recipient: { name: string; alias: string | null },
  context: RenderContext,
): StorageRenderResult | null {
  if (template === null) return null;
  return renderForStorage(template, { recipient, ...context });
}

function templateFor(
  channel: RecipientChannel,
  template: CampaignTemplate | null,
): MessageTemplate | null {
  return template === null ? null : templateForChannel(channel, template);
}

/**
 * What a campaign's shared message says to each person: no text while there
 * is no message, or when a field in it has no value for them.
 */
export async function sharedMessage(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
  saved: SavedTemplate,
) {
  const context = await renderContext(executor, workspaceId, subject);
  const template = templateOf(saved);
  return (channel: RecipientChannel, person: { name: string; alias: string | null }) => {
    const rendered = render(templateFor(channel, template), person, context);
    return { ...textOf(rendered), ownText: false };
  };
}

const textOf = (rendered: StorageRenderResult | null) =>
  rendered?.ok ? { subject: rendered.subject, body: rendered.body } : { subject: null, body: null };

/**
 * Whether the artist wrote this text for one person. A draft from before that
 * was remembered is compared with what the shared message says today.
 */
function hasOwnText(
  draft: {
    channel: RecipientChannel;
    name: string;
    alias: string | null;
    subject: string | null;
    body: string | null;
    ownText: boolean | null;
  },
  template: CampaignTemplate | null,
  context: RenderContext,
): boolean {
  if (draft.body === null) return false;
  if (draft.ownText !== null) return draft.ownText;
  const shared = render(templateFor(draft.channel, template), draft, context);
  return !(shared?.ok === true && shared.subject === draft.subject && shared.body === draft.body);
}

type SavedTemplate = Pick<
  typeof campaign.$inferSelect,
  "subjectTemplate" | "bodyTemplate" | "channelTexts"
>;

function templateOf(row: SavedTemplate): CampaignTemplate | null {
  return row.subjectTemplate !== null && row.bodyTemplate !== ""
    ? { subject: row.subjectTemplate, body: row.bodyTemplate, channels: row.channelTexts }
    : null;
}

/** The channels each contact already has in the campaign. */
async function addedChannelsOf(
  executor: Executor,
  workspaceId: string,
  campaignId: string,
  contactIds: readonly string[],
): Promise<Map<string, RecipientChannel[]>> {
  const added = new Map<string, RecipientChannel[]>();
  if (contactIds.length === 0) return added;
  const rows = await executor
    .select({ contactId: campaignRecipient.contactId, channel: campaignRecipient.channel })
    .from(campaignRecipient)
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
        inArray(campaignRecipient.contactId, [...contactIds]),
      ),
    );
  for (const row of rows) {
    if (row.contactId === null) continue;
    added.set(row.contactId, [...(added.get(row.contactId) ?? []), row.channel]);
  }
  return added;
}

/** Campaigns that sent this track or release, or (part of) it inside a release. */
function campaignsWith(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
): SQL | undefined {
  const inWorkspace = eq(releaseTrack.workspaceId, workspaceId);
  if (subject.releaseId === undefined) {
    const releases = executor
      .select({ id: releaseTrack.releaseId })
      .from(releaseTrack)
      .where(and(inWorkspace, eq(releaseTrack.trackId, subject.trackId)));
    return or(eq(campaign.trackId, subject.trackId), inArray(campaign.releaseId, releases));
  }
  const tracks = () =>
    executor
      .select({ id: releaseTrack.trackId })
      .from(releaseTrack)
      .where(and(inWorkspace, eq(releaseTrack.releaseId, subject.releaseId)));
  const releases = executor
    .select({ id: otherReleaseTrack.releaseId })
    .from(otherReleaseTrack)
    .where(
      and(
        eq(otherReleaseTrack.workspaceId, workspaceId),
        inArray(otherReleaseTrack.trackId, tracks()),
      ),
    );
  return or(
    eq(campaign.releaseId, subject.releaseId),
    inArray(campaign.trackId, tracks()),
    inArray(campaign.releaseId, releases),
  );
}

/**
 * What each contact already got of this track or release, in any campaign,
 * this one included (another channel): approved, waiting or sent messages. A
 * track also counts when it came in a release, and a release also warns when
 * the contact already has one of its tracks.
 */
async function receivedTrackOf(
  executor: Executor,
  workspaceId: string,
  subject: CampaignSubject,
  contactIds: readonly string[],
): Promise<Map<string, ReceivedWarning>> {
  if (contactIds.length === 0) return new Map();
  const rows = await executor
    .select({
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      sentAt: message.sentAt,
      releaseId: campaign.releaseId,
    })
    .from(campaignRecipient)
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(
      message,
      and(
        eq(message.workspaceId, campaignRecipient.workspaceId),
        eq(message.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        inArray(campaignRecipient.contactId, [...contactIds]),
        campaignsWith(executor, workspaceId, subject),
        inArray(message.state, COMMITTED_STATES),
      ),
    );
  const byContact = new Map<string, ReceivedDelivery[]>();
  for (const { contactId, releaseId, ...delivery } of rows) {
    if (contactId === null) continue;
    const whole = subject.releaseId === undefined || releaseId === subject.releaseId;
    byContact.set(contactId, [...(byContact.get(contactId) ?? []), { ...delivery, whole }]);
  }
  const warnings = new Map<string, ReceivedWarning>();
  for (const [contactId, deliveries] of byContact) {
    const warning = receivedSubjectWarning(subject, deliveries);
    if (warning) warnings.set(contactId, warning);
  }
  return warnings;
}

/** At most this many contacts are offered at once; a search or a list reaches the rest. */
export const CANDIDATE_LIMIT = 500;

async function selectCandidates(
  executor: Executor,
  workspaceId: string,
  target: {
    campaignId: string;
    subject: CampaignSubject;
    noEmailAccount: boolean;
    /** Its people had the track before: that is why they are thanked. */
    releaseThanks: boolean;
  },
  where: (SQL | undefined)[],
  limit: number,
): Promise<RecipientCandidate[]> {
  const rows = await executor
    .select({
      contactId: contact.id,
      name: contact.name,
      alias: contact.alias,
      email: contact.email,
      soundcloudUrl: contact.soundcloudUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
      preferredChannel: contact.preferredChannel,
      tags: contact.tags,
      genres: contact.genres,
      doNotContact: contact.doNotContact,
      emailBounced: sql<boolean>`${contact.emailBouncedAt} is not null`,
      hasBell: sql<boolean>`${contact.bellSince} is not null`,
    })
    .from(contact)
    // Sample contacts are fictional: they are never offered as recipients.
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        isNull(contact.archivedAt),
        eq(contact.isSample, false),
        ...where,
      ),
    )
    .orderBy(asc(sql`lower(${contact.name})`), asc(contact.id))
    .limit(limit);
  const ids = rows.map((row) => row.contactId);
  // One after the other: the executor may be a transaction, which runs one query at a time.
  const notContactable = await findNotContactable(workspaceId, ids, { tx: executor });
  const added = await addedChannelsOf(executor, workspaceId, target.campaignId, ids);
  const received = target.releaseThanks
    ? new Map<string, ReceivedWarning>()
    : await receivedTrackOf(executor, workspaceId, target.subject, ids);
  return rows.map(({ doNotContact, preferredChannel, emailBounced, ...row }) => {
    const channels = channelStatuses({
      ...row,
      emailBounced,
      noEmailAccount: target.noEmailAccount,
      addedChannels: added.get(row.contactId) ?? [],
    });
    return {
      ...row,
      channels,
      defaultChannel: defaultChannel(channels, preferredChannel),
      block: recipientBlock({
        optedOut: notContactable.get(row.contactId) === "opted_out",
        doNotContact,
        statuses: channels,
      }),
      receivedTrack: received.get(row.contactId) ?? null,
    };
  });
}

/** The candidates for a campaign: active contacts, with the reason any cannot be added. */
export async function listRecipientCandidates(
  workspaceId: string,
  campaignId: string,
  filter: { query?: string; tag?: string; genre?: string },
  limit = CANDIDATE_LIMIT,
): Promise<RecipientCandidate[]> {
  const database = db();
  const [campaignRow] = await database
    .select({
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      channelAccountId: campaign.channelAccountId,
      releaseThanks: campaign.releaseThanks,
    })
    .from(campaign)
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
  if (!campaignRow) return [];
  const accountId = campaignRow.channelAccountId ?? (await firstAccountId(database, workspaceId));

  const where: (SQL | undefined)[] = [];
  const query = filter.query?.trim();
  if (query) {
    const pattern = containsPattern(query);
    where.push(
      or(
        ilike(contact.name, pattern),
        ilike(contact.alias, pattern),
        ilike(contact.email, pattern),
        ilike(contact.instagramHandle, pattern),
        numberSearch(query),
      ),
    );
  }
  if (filter.tag) where.push(arrayContains(contact.tags, [filter.tag.toLowerCase()]));
  if (filter.genre) where.push(arrayContains(contact.genres, [filter.genre.toLowerCase()]));
  return selectCandidates(
    database,
    workspaceId,
    {
      campaignId,
      subject: subjectOf(campaignRow),
      noEmailAccount: accountId === null,
      releaseThanks: campaignRow.releaseThanks,
    },
    where,
    limit,
  );
}

/** The address a message on this channel goes to; assisted channels open it for the artist. */
function addressFor(candidate: RecipientCandidate, channel: RecipientChannel): string | null {
  switch (channel) {
    case "email":
      return candidate.email;
    case "soundcloud":
      return candidate.soundcloudUrl;
    case "trackstack":
      return candidate.trackstackInboxUrl;
    case "instagram":
      return candidate.instagramHandle;
    case "whatsapp":
      return candidate.whatsappNumber;
  }
}

/**
 * Adds contacts on their default channel (see `defaultChannel`): what ticking a
 * contact in the picker does, and how a preset adds its list.
 */
export async function addRecipients(
  workspaceId: string,
  campaignId: string,
  contactIds: readonly string[],
  actorUserId: string,
): Promise<{ added: number; skipped: number }> {
  return addRecipientChannels(
    workspaceId,
    campaignId,
    [...new Set(contactIds)].map((contactId) => ({ contactId, channel: null })),
    actorUserId,
  );
}

/**
 * Adds contacts as recipients, each on the channels the artist ticked (null:
 * the contact's default channel), each with a draft message rendered from the
 * shared template when there is one. The rules are checked again here: ids
 * come from the browser. Release day adds its thank-you recipients through
 * here too, as the system (no user) and inside its own transaction, so the
 * same opt-out and address rules hold for them.
 */
export async function addRecipientChannels(
  workspaceId: string,
  campaignId: string,
  picks: readonly { contactId: string; channel: RecipientChannel | null }[],
  actorUserId: string | null,
  options: { tx?: Executor; actorKind?: "user" | "system" } = {},
): Promise<{ added: number; skipped: number }> {
  const unique = [
    ...new Map(picks.map((pick) => [`${pick.contactId}:${pick.channel}`, pick])).values(),
  ];
  if (unique.length === 0) return { added: 0, skipped: 0 };
  const run = async (tx: Executor) => {
    const [campaignRow] = await tx
      .select({
        trackId: campaign.trackId,
        releaseId: campaign.releaseId,
        channelAccountId: campaign.channelAccountId,
        releaseThanks: campaign.releaseThanks,
        subjectTemplate: campaign.subjectTemplate,
        bodyTemplate: campaign.bodyTemplate,
        channelTexts: campaign.channelTexts,
        allowDownload: campaign.allowDownload,
        playLimit: campaign.playLimit,
      })
      .from(campaign)
      .where(
        and(
          eq(campaign.workspaceId, workspaceId),
          eq(campaign.id, campaignId),
          // The sample campaign is finished and fictional: nobody joins it.
          eq(campaign.isSample, false),
        ),
      )
      .for("update");
    if (!campaignRow) return { added: 0, skipped: unique.length };
    // Made before the artist connected email: it sends from the account they have now.
    const accountId = campaignRow.channelAccountId ?? (await firstAccountId(tx, workspaceId));
    if (accountId !== campaignRow.channelAccountId) {
      await tx
        .update(campaign)
        .set({ channelAccountId: accountId })
        .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
    }

    const contactIds = [...new Set(unique.map((pick) => pick.contactId))];
    const candidates = new Map(
      (
        await selectCandidates(
          tx,
          workspaceId,
          {
            campaignId,
            subject: subjectOf(campaignRow),
            noEmailAccount: accountId === null,
            releaseThanks: campaignRow.releaseThanks,
          },
          [inArray(contact.id, contactIds)],
          // Everyone who was picked, also when that is more than one page of people holds.
          contactIds.length,
        )
      ).map((candidate) => [candidate.contactId, candidate]),
    );
    const textFor = await sharedMessage(tx, workspaceId, subjectOf(campaignRow), campaignRow);

    const drafts: NewDraft[] = [];
    for (const pick of unique) {
      const candidate = candidates.get(pick.contactId);
      if (!candidate || candidate.block !== null) continue;
      const channel = pick.channel ?? candidate.defaultChannel;
      if (channel === null || candidate.channels[channel] !== "available") continue;
      const address = addressFor(candidate, channel);
      if (address === null) continue;
      // Each channel marks itself taken, so a repeated pick is skipped.
      candidate.channels = { ...candidate.channels, [channel]: "already_added" };
      drafts.push({
        contactId: candidate.contactId,
        channel,
        name: candidate.name,
        toAddress: address,
        // Assisted messages never use the mail account, so they never count
        // against its pace or daily cap.
        channelAccountId: deliveryModeOf(channel) === "automatic" ? accountId : null,
        ...textFor(channel, candidate),
        allowDownload: campaignRow.allowDownload,
        playLimit: campaignRow.playLimit,
      });
    }
    const added = await insertDrafts(
      tx,
      { workspaceId, campaignId, actorKind: options.actorKind ?? "user", actorUserId },
      drafts,
    );
    return { added, skipped: unique.length - added };
  };
  return options.tx ? run(options.tx) : db().transaction(run);
}

/**
 * What `canRemoveRecipient` and `mayHaveArrived` need, for queries on
 * `message` and its `campaignRecipient`.
 */
export function deliveryFacts(executor: Executor) {
  const unknownDelivery = executor
    .select({ id: messageTransition.id })
    .from(messageTransition)
    .where(
      and(
        eq(messageTransition.workspaceId, message.workspaceId),
        eq(messageTransition.messageId, message.id),
        eq(messageTransition.toState, "failed"),
        eq(messageTransition.reason, "delivery_unknown"),
      ),
    );
  return {
    state: message.state,
    deliveryWasUnknown: sql<boolean>`${exists(unknownDelivery)}`,
    channel: campaignRecipient.channel,
    linkWasIssued: sql<boolean>`${copiedBefore(executor)}`,
  };
}

export async function listCampaignRecipients(
  workspaceId: string,
  campaignId: string,
): Promise<CampaignRecipientView[]> {
  const rows = await db()
    .select({
      recipientId: campaignRecipient.id,
      contactId: campaignRecipient.contactId,
      name: sql<string>`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}, '')`,
      toAddress: message.toAddress,
      messageId: message.id,
      ...deliveryFacts(db()),
      kind: message.kind,
      subject: message.subject,
      body: message.body,
      errorCode: message.errorCode,
      sentAt: message.sentAt,
      sendAfter: message.sendAfter,
      sendDelayMinutes: message.sendDelayMinutes,
      approvedAt: message.approvedAt,
      role: contact.role,
      alias: contact.alias,
      pageVersionId: campaignRecipient.pageVersionId,
      normalPage: campaignRecipient.normalPage,
      followUpAt: campaignRecipient.followUpAt,
      firstViewedAt: listenLink.firstViewedAt,
      linkAllowDownload: listenLink.allowDownload,
      linkPlayLimit: listenLink.playLimit,
      linkPlays: listenLink.plays,
      bouncedAt: message.bouncedAt,
      bounceReason: message.bounceReason,
      addressBounced: addressBounced(),
    })
    .from(campaignRecipient)
    .innerJoin(
      message,
      and(
        eq(message.workspaceId, campaignRecipient.workspaceId),
        eq(message.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .leftJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
      ),
    )
    .orderBy(
      asc(sql`lower(coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}))`),
      asc(sql`case when ${message.kind} = 'initial' then 0 else 1 end`),
    );
  const followUpRecipients = new Set(
    rows.filter((row) => row.kind === "follow_up").map((row) => row.recipientId),
  );
  const messagesOf = Map.groupBy(rows, (row) => row.recipientId);
  const notContactableContacts = await findNotContactable(
    workspaceId,
    rows.flatMap((row) => (row.contactId ? [row.contactId] : [])),
  );
  const blockedAddresses = await findBlockedAddresses(workspaceId, rows);
  const replies = await latestReplies(
    workspaceId,
    rows.map((row) => row.messageId),
  );
  return rows.map(
    ({
      linkAllowDownload,
      linkPlayLimit,
      linkPlays,
      bouncedAt,
      bounceReason,
      pageVersionId,
      normalPage,
      ...row
    }) => {
      const notContactable = row.contactId
        ? (notContactableContacts.get(row.contactId) ?? null)
        : null;
      return {
        ...row,
        pageChoice: pageChoiceOf({ pageVersionId, normalPage }),
        bounce: bouncedAt && bounceReason ? { at: bouncedAt, reason: bounceReason } : null,
        followUpExists: followUpRecipients.has(row.recipientId),
        removable: canRemoveRecipient(messagesOf.get(row.recipientId) ?? []),
        reply: replies.get(row.messageId) ?? null,
        replied: (messagesOf.get(row.recipientId) ?? []).some((one) => replies.has(one.messageId)),
        notContactable,
        addressBlock: notContactable ? null : (blockedAddresses.get(row.messageId) ?? null),
        access:
          linkAllowDownload === null || linkPlays === null
            ? null
            : { allowDownload: linkAllowDownload, playLimit: linkPlayLimit, plays: linkPlays },
      };
    },
  );
}

/**
 * What each recipient of a campaign already got of its track: a warning on
 * their drafts in review, such as in a campaign that was run again.
 */
export async function listReceivedTrack(
  workspaceId: string,
  campaignId: string,
): Promise<Map<string, ReceivedWarning>> {
  const database = db();
  const [campaignRow] = await database
    .select({
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      releaseThanks: campaign.releaseThanks,
    })
    .from(campaign)
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
  // Everyone who is thanked had the track already: that is why they are.
  if (!campaignRow || campaignRow.releaseThanks) return new Map();
  const recipients = await database
    .selectDistinct({ contactId: campaignRecipient.contactId })
    .from(campaignRecipient)
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
        isNotNull(campaignRecipient.contactId),
      ),
    );
  return receivedTrackOf(
    database,
    workspaceId,
    subjectOf(campaignRow),
    recipients.flatMap((row) => (row.contactId ? [row.contactId] : [])),
  );
}

async function latestReplies(
  workspaceId: string,
  messageIds: readonly string[],
): Promise<Map<string, NonNullable<CampaignRecipientView["reply"]>>> {
  if (messageIds.length === 0) return new Map();
  const rows = await db()
    .selectDistinctOn([reply.messageId], {
      messageId: reply.messageId,
      receivedAt: reply.receivedAt,
      snippet: reply.snippet,
      source: reply.source,
    })
    .from(reply)
    .where(and(eq(reply.workspaceId, workspaceId), inArray(reply.messageId, [...messageIds])))
    .orderBy(reply.messageId, desc(reply.receivedAt));
  return new Map(rows.map(({ messageId, ...latest }) => [messageId, latest]));
}

/**
 * Changes what one recipient's listening link allows. Works at any time,
 * after sending too, so access can be widened or taken back.
 */
export async function updateRecipientAccess(
  workspaceId: string,
  recipientId: string,
  access: RecipientAccess,
): Promise<boolean> {
  const rows = await db()
    .update(listenLink)
    .set({ allowDownload: access.allowDownload, playLimit: access.playLimit })
    .where(
      and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.campaignRecipientId, recipientId)),
    )
    .returning({ id: listenLink.id });
  return rows.length > 0;
}

/**
 * Removes a recipient, with their messages, link and plays, while none of the
 * messages may have gone out (`canRemoveRecipient`).
 *
 * The messages are locked first, in the order the send job takes its locks
 * (message, then recipient): an approval, a send or a copy in progress finishes
 * before the check, and none can start until the recipient is gone. The facts
 * are read after the lock, so they include what that other step wrote.
 */
export async function removeRecipient(workspaceId: string, recipientId: string): Promise<boolean> {
  const theirMessages = and(
    eq(message.workspaceId, workspaceId),
    eq(message.campaignRecipientId, recipientId),
  );
  return db().transaction(async (tx) => {
    await tx
      .select({ id: message.id })
      .from(message)
      .where(theirMessages)
      // The same order as an erasure.
      .orderBy(asc(message.kind), asc(message.id))
      .for("update");
    const messages = await tx
      .select(deliveryFacts(tx))
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .where(theirMessages);
    if (!canRemoveRecipient(messages)) return false;
    const rows = await tx
      .delete(campaignRecipient)
      .where(
        and(eq(campaignRecipient.workspaceId, workspaceId), eq(campaignRecipient.id, recipientId)),
      )
      .returning({ id: campaignRecipient.id });
    return rows.length > 0;
  });
}

/** Why a draft has no text yet; null when it renders. */
export type RenderProblem = Exclude<StorageRenderResult, { ok: true }>;

/**
 * Puts a message the checks refused on a new campaign, with no draft made
 * from it: a track's preset used on a release can name a track's own field
 * ({{bpm}}). The message step then shows the words and what to change, and
 * nothing can be approved until the artist saves a message that passes.
 */
export async function keepRefusedTemplate(
  workspaceId: string,
  campaignId: string,
  template: CampaignTemplate,
): Promise<void> {
  await db()
    .update(campaign)
    .set({ subjectTemplate: template.subject, bodyTemplate: template.body, updatedAt: new Date() })
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
}

/**
 * For an update of `message` with text that names the contact. The name was
 * read in the statement that locked the message, which can have waited for an
 * erasure and still holds the name from before it.
 */
function stillHasContact(executor: Executor): SQL {
  return exists(
    executor
      .select({ id: campaignRecipient.id })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
          isNotNull(campaignRecipient.contactId),
        ),
      ),
  );
}

/** A campaign's first messages that are still drafts, with who they are for. Locked. */
async function lockDrafts(tx: Executor, workspaceId: string, campaignId: string) {
  return (
    tx
      .select({
        messageId: message.id,
        channel: campaignRecipient.channel,
        subject: message.subject,
        body: message.body,
        ownText: message.ownText,
        name: contact.name,
        alias: contact.alias,
      })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(campaignRecipient.campaignId, campaignId),
          eq(message.kind, "initial"),
          eq(message.state, "draft"),
        ),
      )
      // The same order as an erasure, which can wait for these too.
      .orderBy(asc(message.id))
      .for("update", { of: message })
  );
}

/**
 * Writes what the shared message says to each of these people, in groups;
 * returns the ids of those that still have their contact.
 */
async function writeTexts(
  tx: Executor,
  workspaceId: string,
  texts: readonly { messageId: string; subject: string | null; body: string | null }[],
): Promise<Set<string>> {
  const saved = new Set<string>();
  for (const group of inGroups(texts)) {
    const ids = sql.param(group.map((text) => text.messageId));
    const subjects = sql.param(group.map((text) => text.subject));
    const bodies = sql.param(group.map((text) => text.body));
    const rows = await tx
      .update(message)
      .set({
        subject: sql`shared.subject`,
        body: sql`shared.body`,
        ownText: false,
        updatedAt: new Date(),
      })
      .from(
        sql`unnest(${ids}::uuid[], ${subjects}::text[], ${bodies}::text[]) as shared(message_id, subject, body)`,
      )
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.id, sql`shared.message_id`),
          stillHasContact(tx),
        ),
      )
      .returning({ id: message.id });
    for (const row of rows) saved.add(row.id);
  }
  return saved;
}

export type TemplateSaveResult =
  | { ok: true; rendered: number; personal: number; unrendered: number; missing: ValueField[] }
  | { ok: false; error: "not_found" }
  /** Another tab or member saved a message that the artist has not seen. */
  | { ok: false; error: "changed_elsewhere" }
  /** `channel`: whose own text it is, null for the one for everyone. */
  | { ok: false; error: "render"; problem: RenderProblem; channel: RecipientChannel | null };

/**
 * Saves the shared template and re-renders every draft that still holds the
 * old template's text. Drafts the artist personalised are left alone, and so
 * is everything already approved. `known` holds what the artist knows as the
 * saved message, null for none: any other one is not replaced.
 */
export async function saveCampaignTemplate(
  workspaceId: string,
  campaignId: string,
  template: CampaignTemplate,
  known?: readonly (CampaignTemplate | null)[],
): Promise<TemplateSaveResult> {
  return db().transaction(async (tx) => {
    const [campaignRow] = await tx
      .select({
        trackId: campaign.trackId,
        releaseId: campaign.releaseId,
        subjectTemplate: campaign.subjectTemplate,
        bodyTemplate: campaign.bodyTemplate,
        channelTexts: campaign.channelTexts,
      })
      .from(campaign)
      .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)))
      .for("update");
    if (!campaignRow) return { ok: false, error: "not_found" };
    const { subjectTemplate, bodyTemplate, channelTexts } = campaignRow;
    const stands =
      subjectTemplate === null
        ? null
        : { subject: subjectTemplate, body: bodyTemplate, channels: channelTexts };
    if (known && !isOneOf(stands, [...known, template])) {
      return { ok: false, error: "changed_elsewhere" };
    }
    const context = await renderContext(tx, workspaceId, subjectOf(campaignRow));

    // Problems in the texts themselves are reported before anything is saved.
    const missing = new Set<ValueField>();
    const own = RECIPIENT_CHANNELS.filter((channel) => template.channels?.[channel] !== undefined);
    for (const channel of [null, ...own]) {
      const text = channel === null ? template : templateForChannel(channel, template);
      const sample = renderForStorage(
        { subject: text.subject, body: text.body },
        { recipient: { name: "Sample Recipient" }, ...context },
      );
      if (sample.ok) continue;
      if (sample.error === "invalid_template") {
        return { ok: false, error: "render", problem: sample, channel };
      }
      // Values missing for everyone (the track, the artist profile) are named so
      // the artist knows where to fill them in; per-contact ones show on review.
      if (sample.error === "missing_values") for (const field of sample.fields) missing.add(field);
    }

    await tx
      .update(campaign)
      .set({
        subjectTemplate: template.subject,
        bodyTemplate: template.body,
        channelTexts: template.channels ?? {},
        updatedAt: new Date(),
      })
      .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));

    const previous = templateOf(campaignRow);
    const drafts = await lockDrafts(tx, workspaceId, campaignId);

    let personal = 0;
    const texts: { messageId: string; subject: string | null; body: string | null }[] = [];
    for (const { messageId, ...draft } of drafts) {
      if (hasOwnText(draft, previous, context)) {
        personal += 1;
        continue;
      }
      const after = render(templateFor(draft.channel, template), draft, context);
      texts.push({ messageId, ...textOf(after) });
    }
    const saved = await writeTexts(tx, workspaceId, texts);
    const rendered = saved.size;
    const unrendered = texts.filter(
      (text) => text.body === null && saved.has(text.messageId),
    ).length;
    return { ok: true, rendered, personal, unrendered, missing: [...missing] };
  });
}

/** A saved change that messages can name, and so which drafts to look at. */
export type ChangedWords =
  | { trackId: string }
  | { releaseId: string }
  | { contactId: string }
  | { messageId: string }
  | "profile";

/**
 * Writes the drafts that follow their campaign's shared message again, after a
 * title or a name in it changed. Call it when the change is saved: this takes
 * its own locks, in the order of `saveCampaignTemplate`. Texts the artist
 * wrote for one person stay, and so does everything already approved.
 */
export async function rewriteSharedDrafts(
  workspaceId: string,
  changed: ChangedWords,
): Promise<void> {
  const about =
    changed === "profile"
      ? undefined
      : "trackId" in changed
        ? eq(campaign.trackId, changed.trackId)
        : "releaseId" in changed
          ? eq(campaign.releaseId, changed.releaseId)
          : "contactId" in changed
            ? eq(campaignRecipient.contactId, changed.contactId)
            : eq(message.id, changed.messageId);
  const campaigns = await db()
    .selectDistinct({ id: campaign.id })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.kind, "initial"),
        eq(message.state, "draft"),
        // One without a text got none because a value was missing.
        or(eq(message.ownText, false), isNull(message.body)),
        about,
      ),
    );
  for (const { id } of campaigns) {
    await db().transaction(async (tx) => {
      const [row] = await tx
        .select({
          trackId: campaign.trackId,
          releaseId: campaign.releaseId,
          subjectTemplate: campaign.subjectTemplate,
          bodyTemplate: campaign.bodyTemplate,
          channelTexts: campaign.channelTexts,
        })
        .from(campaign)
        .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, id)))
        .for("update");
      if (!row) return;
      const template = templateOf(row);
      const drafts = await lockDrafts(tx, workspaceId, id);
      const context = await renderContext(tx, workspaceId, subjectOf(row));
      const texts = drafts.flatMap(({ messageId, ...draft }) => {
        if (draft.body !== null && draft.ownText !== false) return [];
        const today = textOf(render(templateFor(draft.channel, template), draft, context));
        const same = today.subject === draft.subject && today.body === draft.body;
        return same ? [] : [{ messageId, ...today }];
      });
      await writeTexts(tx, workspaceId, texts);
    });
  }
}

/** One person in the composer's preview: only what writing their message needs. */
export interface PreviewRecipientRow {
  messageId: string;
  /** For the server's own lookups (the catalog line); not sent to the browser. */
  contactId: string;
  name: string;
  alias: string | null;
  channel: RecipientChannel;
  /** Their saved text, when saving the shared message will not change it. */
  kept: { reason: KeptReason; subject: string | null; body: string | null } | null;
  /** Nothing goes out to them, whatever the message says. */
  notContactable: NotContactableReason | null;
  addressBounced: boolean;
}

export interface PreviewRows extends RenderContext {
  /** The sender name on the mail account, as the email's From line shows it. */
  fromName: string | null;
  recipients: PreviewRecipientRow[];
}

/**
 * What the composer needs to show each recipient's message while the artist
 * types. Saved texts hold link placeholders, so no listening token can reach
 * the browser, and addresses stay on the server.
 */
export async function getPreviewRows(
  workspaceId: string,
  campaignId: string,
): Promise<PreviewRows | null> {
  const database = db();
  const [campaignRow] = await database
    .select({
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      channelTexts: campaign.channelTexts,
      fromName: channelAccount.fromName,
    })
    .from(campaign)
    .leftJoin(
      channelAccount,
      and(
        eq(channelAccount.workspaceId, campaign.workspaceId),
        eq(channelAccount.id, campaign.channelAccountId),
      ),
    )
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
  if (!campaignRow) return null;
  const context = await renderContext(database, workspaceId, subjectOf(campaignRow));
  const rows = await database
    .select({
      messageId: message.id,
      contactId: contact.id,
      name: contact.name,
      alias: contact.alias,
      channel: campaignRecipient.channel,
      state: message.state,
      subject: message.subject,
      body: message.body,
      ownText: message.ownText,
      addressBounced: addressBounced(),
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
        eq(message.kind, "initial"),
      ),
    )
    // The review step lists people in the same order.
    .orderBy(asc(sql`lower(${contact.name})`), asc(message.id));
  const contactIds = rows.map((row) => row.contactId);
  const notContactable = await findNotContactable(workspaceId, contactIds);
  const template = templateOf(campaignRow);
  return {
    ...context,
    fromName: campaignRow.fromName,
    recipients: rows.map((row) => {
      const reason = keptReason(row.state, hasOwnText(row, template, context));
      return {
        messageId: row.messageId,
        contactId: row.contactId,
        name: row.name,
        alias: row.alias,
        channel: row.channel,
        kept: reason === null ? null : { reason, subject: row.subject, body: row.body },
        notContactable: notContactable.get(row.contactId) ?? null,
        addressBounced: row.addressBounced,
      };
    }),
  };
}

async function draftWithContext(executor: Executor, workspaceId: string, messageId: string) {
  const [row] = await executor
    .select({
      campaignId: campaignRecipient.campaignId,
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      channelTexts: campaign.channelTexts,
      name: contact.name,
      alias: contact.alias,
      channel: campaignRecipient.channel,
      kind: message.kind,
      state: message.state,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)))
    .for("update", { of: message });
  return row ?? null;
}

export type MessageTextResult =
  /** `text`: what the message says now, its fields filled in. */
  | { ok: true; text: { subject: string | null; body: string | null } }
  | { ok: false; error: "not_found" | "not_a_draft" }
  | { ok: false; error: "render"; problem: RenderProblem };

/**
 * Saves a personal text for one recipient. It may use merge fields too, and it
 * is rendered the same way as the shared template.
 */
export async function saveMessageText(
  workspaceId: string,
  messageId: string,
  text: MessageText,
): Promise<MessageTextResult> {
  return db().transaction(async (tx) => {
    const draft = await draftWithContext(tx, workspaceId, messageId);
    if (!draft) return { ok: false, error: "not_found" };
    if (draft.state !== "draft") return { ok: false, error: "not_a_draft" };
    const context = await renderContext(tx, workspaceId, subjectOf(draft));
    // SoundCloud, Trackstack, Instagram and WhatsApp messages have no subject line.
    const own: MessageTemplate = draft.channel === "email" ? text : { ...text, subject: null };
    const result = renderForStorage(own, {
      recipient: draft,
      ...context,
    });
    if (!result.ok) return { ok: false, error: "render", problem: result };
    const shared = textOf(render(templateFor(draft.channel, templateOf(draft)), draft, context));
    const saved = await tx
      .update(message)
      .set({
        subject: result.subject,
        body: result.body,
        // Saved with the words of the shared message, it goes on following it.
        ownText: result.subject !== shared.subject || result.body !== shared.body,
        updatedAt: new Date(),
      })
      .where(
        and(eq(message.workspaceId, workspaceId), eq(message.id, messageId), stillHasContact(tx)),
      )
      .returning({ subject: message.subject, body: message.body });
    const [now] = saved;
    return now ? { ok: true, text: now } : { ok: false, error: "not_found" };
  });
}

/** Puts the shared template's text back on a personalised draft. */
export async function resetMessageText(workspaceId: string, messageId: string): Promise<boolean> {
  return db().transaction(async (tx) => {
    const draft = await draftWithContext(tx, workspaceId, messageId);
    if (!draft || draft.state !== "draft" || draft.kind !== "initial") return false;
    const context = await renderContext(tx, workspaceId, subjectOf(draft));
    const rendered = render(templateFor(draft.channel, templateOf(draft)), draft, context);
    const saved = await tx
      .update(message)
      .set({
        ...textOf(rendered),
        ownText: false,
        updatedAt: new Date(),
      })
      .where(
        and(eq(message.workspaceId, workspaceId), eq(message.id, messageId), stillHasContact(tx)),
      )
      .returning({ id: message.id });
    return saved.length > 0;
  });
}

/**
 * Why each draft without a text got none, for the review page, by message id.
 * A draft that would have a text now is left out.
 */
export async function listRenderProblems(
  workspaceId: string,
  campaignId: string,
): Promise<Map<string, RenderProblem>> {
  const problems = new Map<string, RenderProblem>();
  const database = db();
  const drafts = await database
    .select({
      messageId: message.id,
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      channelTexts: campaign.channelTexts,
      channel: campaignRecipient.channel,
      name: contact.name,
      alias: contact.alias,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
        eq(message.state, "draft"),
        isNull(message.body),
      ),
    );
  // The same campaign on every row.
  const template = drafts[0] ? templateOf(drafts[0]) : null;
  if (!drafts[0] || template === null) return problems;
  const context = await renderContext(database, workspaceId, subjectOf(drafts[0]));
  for (const draft of drafts) {
    const result = render(templateFor(draft.channel, template), draft, context);
    if (result !== null && !result.ok) problems.set(draft.messageId, result);
  }
  return problems;
}

/**
 * Whether the campaign's messages may be approved now (release-day.ts
 * `thanksMayGo`). The track row is read with a share lock, so an approval
 * and "Not out yet" (which updates the track first) take turns: the undo
 * then finds the approved messages, or the approval sees the track not out.
 */
async function mayApproveNow(tx: Executor, workspaceId: string, campaignId: string) {
  const [row] = await tx
    .select({ releaseThanks: campaign.releaseThanks, trackId: campaign.trackId })
    .from(campaign)
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
  if (!row?.releaseThanks || row.trackId === null) return true;
  const [subject] = await tx
    .select({ releasedAt: track.releasedAt })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, row.trackId)))
    .for("share");
  return thanksMayGo({ releaseThanks: true, trackReleasedAt: subject?.releasedAt ?? null });
}

/**
 * Approves drafts that have their final text: the artist's explicit decision
 * that this exact message may be delivered (CLAUDE.md §2.1). `messageIds`
 * null approves every ready draft of the campaign. Follow-ups are approved
 * one by one only, never in a batch, and only while the recipient has still
 * not opened the link or replied.
 */
export async function approveMessages(
  workspaceId: string,
  campaignId: string,
  messageIds: readonly string[] | null,
  actorUserId: string,
  options: { now?: Date } = {},
): Promise<{ approved: number }> {
  const asShown = () => true;
  const { approved } = await approveDrafts(
    { workspaceId, campaignId, messageIds, actorUserId, ...options },
    asShown,
  );
  return { approved };
}

/** A message on Review, with the print of the words it showed (`wordsPrint`). */
export interface ShownMessage {
  messageId: string;
  words: string;
}

/**
 * `approveMessages` for the artist's button on Review: only messages that
 * still say what the page showed. `changed` holds those that say something
 * else by now, or go to another address. They stay drafts until the artist
 * has seen them.
 */
export async function approveShownMessages(
  workspaceId: string,
  campaignId: string,
  shown: readonly ShownMessage[],
  actorUserId: string,
): Promise<{ approved: number; changed: string[] }> {
  const words = new Map(shown.map((item) => [item.messageId, item.words]));
  return approveDrafts(
    { workspaceId, campaignId, messageIds: [...words.keys()], actorUserId },
    (draft) => words.get(draft.messageId) === wordsPrint(draft),
  );
}

interface Approval {
  workspaceId: string;
  campaignId: string;
  messageIds: readonly string[] | null;
  actorUserId: string;
  now?: Date;
}

type DraftWords = Parameters<typeof wordsPrint>[0] & { messageId: string };

async function approveDrafts(
  { workspaceId, campaignId, messageIds, actorUserId, ...options }: Approval,
  asShown: (draft: DraftWords) => boolean,
): Promise<{ approved: number; changed: string[] }> {
  return db().transaction(async (tx) => {
    // "It's out" waits while its track is not out (Not out yet).
    if (!(await mayApproveNow(tx, workspaceId, campaignId))) return { approved: 0, changed: [] };
    // Nobody is sent a page with nothing to play.
    if ((await listSilentTracks(workspaceId, campaignId, tx)).length > 0)
      return { approved: 0, changed: [] };
    const conditions: (SQL | undefined)[] = [
      eq(message.workspaceId, workspaceId),
      eq(campaignRecipient.campaignId, campaignId),
      eq(message.state, "draft"),
      isNotNull(message.body),
      isNotNull(campaignRecipient.contactId),
      ne(message.body, ""),
      eq(campaign.isSample, false),
    ];
    if (messageIds !== null) conditions.push(inArray(message.id, [...messageIds]));
    if (messageIds?.length !== 1) conditions.push(eq(message.kind, "initial"));
    const found = await tx
      .select({
        messageId: message.id,
        kind: message.kind,
        campaignRecipientId: message.campaignRecipientId,
        contactId: campaignRecipient.contactId,
        channel: campaignRecipient.channel,
        subject: message.subject,
        body: message.body,
        toAddress: message.toAddress,
        addressBounced: addressBounced(),
        delayMinutes: message.sendDelayMinutes,
      })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .leftJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(and(...conditions))
      // Approved, so locked, in the same order as an erasure locks them.
      .orderBy(asc(message.id))
      .for("update", { of: message });
    const drafts = found.filter((draft) => asShown(draft));
    const changed = found.filter((draft) => !asShown(draft)).map((draft) => draft.messageId);
    // An opt-out recorded since the draft was written keeps it from approval.
    const blocked = await findNotContactable(
      workspaceId,
      drafts.flatMap((draft) => (draft.contactId ? [draft.contactId] : [])),
      { tx },
    );
    // So does one by whoever has the address on the draft, as before delivery.
    const blockedAddresses = await findBlockedAddresses(workspaceId, drafts, { tx });
    const ready = drafts.filter(
      (draft) =>
        draft.contactId &&
        !blocked.has(draft.contactId) &&
        !blockedAddresses.has(draft.messageId) &&
        (draft.channel !== "email" ||
          (draft.subject !== null && draft.toAddress !== null && !draft.addressBounced)),
    );

    const wanted: typeof ready = [];
    for (const draft of ready) {
      const goes =
        draft.kind !== "follow_up" ||
        (await followUpStillWanted(tx, workspaceId, draft.campaignRecipientId));
      if (goes) wanted.push(draft);
    }

    const now = options.now ?? new Date();
    const approved = await applyMessageTransitions(tx, {
      workspaceId,
      messageIds: wanted.map((draft) => draft.messageId),
      event: "approve",
      actor: "user",
      actorUserId,
      // Why it did not go out before is answered now.
      set: { errorCode: null, sendAfter: null },
      now,
    });
    // Approval is the artist's go: email joins the paced send queue, and
    // SoundCloud, Trackstack, Instagram and WhatsApp go to the assisted queue (ADR-0003 §4).
    // The approval only decides when an email may go, never whether.
    const times = wanted.flatMap((draft) => {
      const at = sendAfter({ ...draft, now });
      return at !== null && approved.has(draft.messageId)
        ? [{ messageId: draft.messageId, at }]
        : [];
    });
    await writeSendAfter(tx, workspaceId, "approved", times);
    await applyMessageTransitions(tx, {
      workspaceId,
      messageIds: [...approved],
      event: "queue",
      actor: "system",
      now,
    });
    return { approved: approved.size, changed };
  });
}

/** Sets when each of these emails may go, in groups; null: as soon as the pace allows. */
async function writeSendAfter(
  tx: Executor,
  workspaceId: string,
  state: MessageState,
  times: readonly { messageId: string; at: Date | null }[],
): Promise<void> {
  for (const group of inGroups(times)) {
    const ids = sql.param(group.map((time) => time.messageId));
    const moments = sql.param(group.map((time) => time.at?.toISOString() ?? null));
    await tx
      .update(message)
      .set({ sendAfter: sql`due.at` })
      .from(sql`unnest(${ids}::uuid[], ${moments}::timestamptz[]) as due(message_id, at)`)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.id, sql`due.message_id`),
          eq(message.state, state),
        ),
      );
  }
}

/**
 * "Send later": sets the delay of these emails, or takes it off with null.
 * It says when an approved email may go, never whether. A draft keeps the
 * delay until its approval, where it starts; an email that is approved and
 * waiting is planned again from now. Returns how many it changed: an email
 * that is on its way, or gone, keeps its time.
 */
export async function setSendDelay(
  workspaceId: string,
  campaignId: string,
  messageIds: readonly string[],
  delayMinutes: number | null,
  now: Date = new Date(),
): Promise<number> {
  return db().transaction(async (tx) => {
    const found = await tx
      .select({
        messageId: message.id,
        state: message.state,
        channel: campaignRecipient.channel,
      })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(campaignRecipient.campaignId, campaignId),
          sql`${message.id} = any(${sql.param([...messageIds])}::uuid[])`,
          eq(campaignRecipient.channel, "email"),
          inArray(message.state, ["draft", "queued"]),
          isNull(campaign.archivedAt),
          eq(campaign.isSample, false),
        ),
      )
      // The order of approveMessages, so the two wait for each other.
      .orderBy(asc(message.id))
      .for("update", { of: message });
    if (found.length === 0) return 0;
    await tx
      .update(message)
      .set({ sendDelayMinutes: delayMinutes })
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          sql`${message.id} = any(${sql.param(found.map((row) => row.messageId))}::uuid[])`,
        ),
      );
    const times = found
      .filter((row) => row.state === "queued")
      .map((row) => ({
        messageId: row.messageId,
        at: sendAfter({ ...row, now, delayMinutes }),
      }));
    await writeSendAfter(tx, workspaceId, "queued", times);
    return found.length;
  });
}

export async function cancelMessage(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
): Promise<boolean> {
  const result = await applyMessageTransition(db(), {
    workspaceId,
    messageId,
    event: "cancel",
    actor: "user",
    actorUserId,
    // The code of an earlier attempt is not why it was cancelled.
    set: { errorCode: null },
  });
  return result.ok;
}

/**
 * Back to draft after a failure or a cancel; it needs a new approval. An
 * email goes to the contact's address of today, which may have been corrected
 * because the first try failed.
 */
export async function reopenMessage(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const result = await applyMessageTransition(tx, {
      workspaceId,
      messageId,
      event: "reopen",
      actor: "user",
      actorUserId,
      set: { errorCode: null, errorMessage: null },
    });
    if (!result.ok) return false;
    const [email] = await tx
      .select({
        id: message.id,
        campaignRecipientId: message.campaignRecipientId,
        state: message.state,
        toAddress: message.toAddress,
        today: contact.email,
      })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.id, messageId),
          eq(campaignRecipient.channel, "email"),
        ),
      );
    if (email) {
      await moveWaitingEmails(tx, workspaceId, [email], email.today, {
        actor: "user",
        actorUserId,
      });
    }
    return true;
  });
}

/**
 * The artist found the email in their Sent folder after a failure that may
 * have delivered it (ADR-0003 §4). SoundCloud, Trackstack, Instagram and WhatsApp messages are
 * marked as sent from the send-by-hand list only, which checks the opt-out
 * and that the message was copied with its private link.
 */
export async function markMessageSent(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({ state: message.state })
      .from(message)
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)))
      .for("update");
    if (row?.state !== "failed") return false;
    const result = await applyMessageTransition(tx, {
      workspaceId,
      messageId,
      event: "mark_sent",
      actor: "user",
      actorUserId,
    });
    return result.ok;
  });
}
