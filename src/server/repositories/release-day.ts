import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenLink,
  listenLinkToken,
  listenLinkTrack,
  listenSession,
  message,
  releaseClick,
  releaseTrack,
  reply,
  track,
  trackReleaseLink,
  workspace,
  type DeliveryChannel,
} from "@/server/db/schema";
import { isOutBy, type ReleaseLinkInput, type StoreClickCount } from "@/server/domain/release-day";
import type { TrackStatus } from "@/server/domain/tracks";
import { firstAccountId } from "./channel-accounts";
import type { CampaignStatus } from "./campaigns";
import { applyMessageTransitions, type Executor } from "./messages";

export interface ReleaseLinkView {
  position: number;
  url: string;
  /** The artist's own name; null: named from the address. */
  label: string | null;
}

export interface ReleaseDayView {
  status: TrackStatus;
  releaseDate: string | null;
  releaseDaySetAt: Date | null;
  releasedAt: Date | null;
  timeZone: string;
  links: ReleaseLinkView[];
  thanksCampaign: { id: string; status: CampaignStatus } | null;
  /** Presses by link and the name the button had; countStorePresses adds them up. */
  clicks: StoreClickCount[];
}

/** The public links of a track, in button order. */
export async function listReleaseLinks(
  workspaceId: string,
  trackId: string,
  executor: Executor = db(),
): Promise<ReleaseLinkView[]> {
  return executor
    .select({
      position: trackReleaseLink.position,
      url: trackReleaseLink.url,
      label: trackReleaseLink.label,
    })
    .from(trackReleaseLink)
    .where(
      and(eq(trackReleaseLink.workspaceId, workspaceId), eq(trackReleaseLink.trackId, trackId)),
    )
    .orderBy(asc(trackReleaseLink.position));
}

/** The track's thank-you campaign (any status), unless it was archived. */
export async function findThanksCampaign(executor: Executor, workspaceId: string, trackId: string) {
  const [row] = await executor
    .select({ id: campaign.id, status: campaign.status })
    .from(campaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.trackId, trackId),
        eq(campaign.releaseThanks, true),
        isNull(campaign.archivedAt),
      ),
    )
    .orderBy(asc(campaign.createdAt))
    .limit(1);
  return row ?? null;
}

/** Everything the track page and the Release day form show. */
export async function getReleaseDay(
  workspaceId: string,
  trackId: string,
): Promise<ReleaseDayView | null> {
  const database = db();
  const [row] = await database
    .select({
      status: track.status,
      releaseDate: track.releaseDate,
      releaseDaySetAt: track.releaseDaySetAt,
      releasedAt: track.releasedAt,
      timeZone: workspace.timezone,
    })
    .from(track)
    .innerJoin(workspace, eq(workspace.id, track.workspaceId))
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  if (!row) return null;
  const [links, thanksCampaign, clicks] = await Promise.all([
    listReleaseLinks(workspaceId, trackId, database),
    findThanksCampaign(database, workspaceId, trackId),
    database
      .select({
        url: releaseClick.url,
        store: releaseClick.store,
        count: count(),
        // A group always has a press, so its latest is never null.
        lastAt: sql<Date>`max(${releaseClick.createdAt})`.mapWith(releaseClick.createdAt),
      })
      .from(releaseClick)
      .where(and(eq(releaseClick.workspaceId, workspaceId), eq(releaseClick.trackId, trackId)))
      .groupBy(releaseClick.url, releaseClick.store),
  ]);
  return { ...row, links, thanksCampaign, clicks };
}

/** Messages about the track itself that would still go out; its thank-you is not one of them. */
export async function countWaitingMessages(workspaceId: string, trackId: string): Promise<number> {
  const [row] = await db()
    .select({ waiting: count() })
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
        eq(campaign.trackId, trackId),
        eq(campaign.releaseThanks, false),
        isNull(campaign.archivedAt),
        inArray(message.state, ["approved", "queued", "awaiting_manual"]),
      ),
    );
  return row?.waiting ?? 0;
}

export type SaveReleaseDayRow =
  { ok: true; out: boolean; trackTitle: string; trackVersion: string | null } | { ok: false };

/**
 * Stores the date and links (in place of the old ones) and the status they
 * mean: out at once when the date has begun in the artist's zone, Scheduled
 * otherwise. Runs in the caller's transaction.
 */
export async function storeReleaseDay(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  input: { releaseDate: string; links: readonly ReleaseLinkInput[] },
  now: Date,
): Promise<SaveReleaseDayRow> {
  // Before the track, and until the day is stored: the artist's clock
  // (followDeviceClock) must not change between reading it and using it.
  const [artist] = await tx
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .for("share");
  const [row] = await tx
    .select({ title: track.title, version: track.version })
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        eq(track.id, trackId),
        eq(track.isSample, false),
        isNull(track.archivedAt),
      ),
    )
    .for("update");
  if (!artist || !row) return { ok: false };
  const out = isOutBy(input.releaseDate, artist.timeZone, now);
  await tx
    .delete(trackReleaseLink)
    .where(
      and(eq(trackReleaseLink.workspaceId, workspaceId), eq(trackReleaseLink.trackId, trackId)),
    );
  await tx.insert(trackReleaseLink).values(
    input.links.map((link, index) => ({
      workspaceId,
      trackId,
      position: index + 1,
      url: link.url,
      label: link.label,
    })),
  );
  await tx
    .update(track)
    .set({
      releaseDate: input.releaseDate,
      releaseDaySetAt: sql`coalesce(${track.releaseDaySetAt}, ${now.toISOString()}::timestamptz)`,
      status: out ? "released" : "scheduled",
      releasedAt: out
        ? sql`coalesce(${track.releasedAt}, ${now.toISOString()}::timestamptz)`
        : null,
    })
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return { ok: true, out, trackTitle: row.title, trackVersion: row.version };
}

/** "Not out yet": the private pages come back. Links, date and any draft stay. */
export async function clearReleaseDay(
  workspaceId: string,
  trackId: string,
  executor: Executor = db(),
): Promise<boolean> {
  const updated = await executor
    .update(track)
    .set({ releaseDaySetAt: null, releasedAt: null, status: "unreleased" })
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        eq(track.id, trackId),
        eq(track.isSample, false),
        isNotNull(track.releaseDaySetAt),
      ),
    )
    .returning({ id: track.id });
  return updated.length > 0;
}

/**
 * When the track came out (null: not out), read with a share lock held to
 * the end of the transaction. "locked" when `skipLocked` is set and the
 * track is being changed right now.
 *
 * Lock order for a release thank-you: the track row first, then its
 * messages. Not out yet (clearReleaseDay, then holdThanksForRelease), an
 * approval (mayApproveNow in campaigns.ts) and the copy step all take them
 * in this order, so they take turns and can't deadlock. The send job
 * already holds the message when it gets here, so it never waits for the
 * track: it skips and tries again later.
 */
export async function lockTrackRelease(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  options: { skipLocked?: boolean } = {},
): Promise<{ releasedAt: Date | null } | "locked"> {
  const [row] = await tx
    .select({ releasedAt: track.releasedAt })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)))
    .for("share", options.skipLocked ? { skipLocked: true } : {});
  if (row) return row;
  if (!options.skipLocked) return { releasedAt: null };
  // SKIP LOCKED returns no row for a missing track too. Only a track that
  // exists is "locked"; a missing one is not out, so its thank-you is held
  // back instead of keeping the account busy forever.
  const [exists] = await tx
    .select({ id: track.id })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return exists ? "locked" : { releasedAt: null };
}

/**
 * Moves the track's thank-you messages that have not gone out back to draft,
 * their text kept, because the track is no longer out: each needs a new
 * approval once it is. An assisted message the artist already copied stays,
 * as it may be on its way; it can be marked as sent, never copied again
 * (assisted-queue.ts). Returns how many moved.
 */
export async function holdThanksForRelease(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  actorUserId: string,
): Promise<number> {
  const copied = exists(
    tx
      .select({ one: sql`1` })
      .from(listenLinkToken)
      .where(
        and(
          eq(listenLinkToken.workspaceId, message.workspaceId),
          eq(listenLinkToken.messageId, message.id),
        ),
      ),
  );
  const waiting = await tx
    .select({ id: message.id })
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
        eq(campaign.trackId, trackId),
        eq(campaign.releaseThanks, true),
        or(
          inArray(message.state, ["approved", "queued"]),
          and(eq(message.state, "awaiting_manual"), not(copied)),
        ),
      ),
    )
    // The same order as an erasure, which can wait for these too.
    .orderBy(asc(message.kind), asc(message.id))
    .for("update", { of: message });
  const held = await applyMessageTransitions(tx, {
    workspaceId,
    messageIds: waiting.map((row) => row.id),
    event: "hold_for_release",
    actor: "user",
    actorUserId,
  });
  return held.size;
}

export interface ReleaseCandidate {
  workspaceId: string;
  trackId: string;
  title: string;
  version: string | null;
  status: TrackStatus;
  releaseDate: string | null;
  releaseDaySetAt: Date | null;
  releasedAt: Date | null;
  timeZone: string;
}

/**
 * Tracks set ahead whose date may have begun somewhere: every zone is at
 * most 14 hours ahead of UTC, so dates up to tomorrow in UTC are read and
 * the caller decides in each artist's zone. With `workspaceId`, only that
 * artist's.
 */
export async function listReleaseCandidates(
  now: Date,
  workspaceId?: string,
  executor: Executor = db(),
): Promise<ReleaseCandidate[]> {
  const latest = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return executor
    .select({
      workspaceId: track.workspaceId,
      trackId: track.id,
      title: track.title,
      version: track.version,
      status: track.status,
      releaseDate: track.releaseDate,
      releaseDaySetAt: track.releaseDaySetAt,
      releasedAt: track.releasedAt,
      timeZone: workspace.timezone,
    })
    .from(track)
    .innerJoin(workspace, eq(workspace.id, track.workspaceId))
    .where(
      and(
        isNotNull(track.releaseDaySetAt),
        isNull(track.releasedAt),
        eq(track.status, "scheduled"),
        isNull(track.archivedAt),
        eq(track.isSample, false),
        lte(track.releaseDate, latest),
        workspaceId === undefined ? undefined : eq(track.workspaceId, workspaceId),
      ),
    )
    .orderBy(asc(track.releaseDate), asc(track.title));
}

/**
 * Turns one scheduled track out. The conditions are checked again in the
 * update itself, so two sweeps at once switch it once; null when it was not
 * (or no longer) waiting.
 */
export async function markReleased(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  now: Date,
  /** The artist's local date now (YYYY-MM-DD); the date is checked again here. */
  today: string,
): Promise<{ title: string; version: string | null } | null> {
  const [row] = await tx
    .update(track)
    .set({ status: "released", releasedAt: now })
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        eq(track.id, trackId),
        eq(track.status, "scheduled"),
        isNotNull(track.releaseDaySetAt),
        isNull(track.releasedAt),
        isNull(track.archivedAt),
        // The artist may have moved the day ahead since the sweep listed it.
        lte(track.releaseDate, today),
      ),
    )
    .returning({ title: track.title, version: track.version });
  return row ?? null;
}

/**
 * The people who supported the track: on its own campaigns (not the
 * thank-you), they played it (more than 5 seconds, play.ts), answered, or
 * replied. On an EP or album campaign, they played this track, answered
 * "Will you play it?" for it, or picked it as their favourite; a reply or a
 * rating there is about the whole release, so it does not count for one
 * track. One pick per contact, on the channel of their latest support.
 * Opt-outs and "do not contact" are left to addRecipientChannels, which
 * refuses them on every channel.
 */
export async function findSupporters(
  tx: Executor,
  workspaceId: string,
  trackId: string,
): Promise<{ contactId: string; channel: DeliveryChannel }[]> {
  const answered = exists(
    tx
      .select({ one: sql`1` })
      .from(feedback)
      .where(
        and(
          eq(feedback.workspaceId, listenLink.workspaceId),
          eq(feedback.listenLinkId, listenLink.id),
        ),
      ),
  );
  const replied = exists(
    tx
      .select({ one: sql`1` })
      .from(reply)
      .innerJoin(
        message,
        and(eq(message.workspaceId, reply.workspaceId), eq(message.id, reply.messageId)),
      )
      .where(
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
        ),
      ),
  );
  const pick = {
    contactId: campaignRecipient.contactId,
    channel: campaignRecipient.channel,
    createdAt: campaignRecipient.createdAt,
    id: campaignRecipient.id,
  };
  const recipientOf = and(
    eq(campaignRecipient.workspaceId, listenLink.workspaceId),
    eq(campaignRecipient.id, listenLink.campaignRecipientId),
  );
  const campaignOf = and(
    eq(campaign.workspaceId, campaignRecipient.workspaceId),
    eq(campaign.id, campaignRecipient.campaignId),
  );
  const promoted = and(
    eq(campaign.releaseThanks, false),
    eq(campaign.isSample, false),
    isNotNull(campaignRecipient.contactId),
  );
  // Three parts: the track's own campaigns, the per-track rows of release
  // links (from the listen_link_track workspace and track index), and release
  // favourites. Feedback has no index on the favourite track, so the last
  // part scans feedback rows (one per link at most).
  const own = await tx
    .select(pick)
    .from(campaign)
    .innerJoin(campaignRecipient, campaignOf)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.trackId, trackId),
        promoted,
        or(gt(listenLink.plays, 0), answered, replied),
      ),
    );
  const onRelease = await tx
    .select(pick)
    .from(listenLinkTrack)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, listenLinkTrack.workspaceId),
        eq(listenLink.id, listenLinkTrack.listenLinkId),
      ),
    )
    .innerJoin(campaignRecipient, recipientOf)
    .innerJoin(campaign, campaignOf)
    .where(
      and(
        eq(listenLinkTrack.workspaceId, workspaceId),
        eq(listenLinkTrack.trackId, trackId),
        or(gt(listenLinkTrack.plays, 0), isNotNull(listenLinkTrack.willPlay)),
        isNotNull(campaign.releaseId),
        promoted,
      ),
    );
  const favourites = await tx
    .select(pick)
    .from(feedback)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, feedback.workspaceId),
        eq(listenLink.id, feedback.listenLinkId),
      ),
    )
    .innerJoin(campaignRecipient, recipientOf)
    .innerJoin(campaign, campaignOf)
    .where(
      and(
        eq(feedback.workspaceId, workspaceId),
        eq(feedback.favoriteTrackId, trackId),
        isNotNull(campaign.releaseId),
        promoted,
      ),
    );
  // Latest support first, so each contact keeps the channel they last answered on.
  const rows = [...own, ...onRelease, ...favourites].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1),
  );
  const picks = new Map<string, DeliveryChannel>();
  for (const row of rows) {
    if (row.contactId !== null && !picks.has(row.contactId)) picks.set(row.contactId, row.channel);
  }
  return [...picks].map(([contactId, channel]) => ({ contactId, channel }));
}

/**
 * The account the thank-you email goes from: the one the latest campaign
 * of the track, or of a release it is on, used; else the workspace's
 * first; null when there is none.
 */
async function accountFor(tx: Executor, workspaceId: string, trackId: string) {
  const onRelease = exists(
    tx
      .select({ one: sql`1` })
      .from(releaseTrack)
      .where(
        and(
          eq(releaseTrack.workspaceId, campaign.workspaceId),
          eq(releaseTrack.releaseId, campaign.releaseId),
          eq(releaseTrack.trackId, trackId),
        ),
      ),
  );
  const [used] = await tx
    .select({ id: campaign.channelAccountId })
    .from(campaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        or(eq(campaign.trackId, trackId), onRelease),
        isNotNull(campaign.channelAccountId),
      ),
    )
    .orderBy(desc(campaign.createdAt))
    .limit(1);
  if (used?.id) return used.id;
  return firstAccountId(tx, workspaceId);
}

/**
 * A new, empty thank-you draft campaign with this text; the caller adds the
 * recipients.
 */
export async function createThanksCampaign(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  text: { name: string; subject: string; body: string },
  createdBy: string | null,
): Promise<string> {
  const [settings] = await tx
    .select({ linkExpiryDays: workspace.defaultLinkExpiryDays })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  const [row] = await tx
    .insert(campaign)
    .values({
      workspaceId,
      trackId,
      name: text.name,
      channelAccountId: await accountFor(tx, workspaceId, trackId),
      subjectTemplate: text.subject,
      bodyTemplate: text.body,
      linkExpiryDays: settings?.linkExpiryDays ?? 30,
      releaseThanks: true,
      createdBy,
    })
    .returning({ id: campaign.id });
  if (!row) throw new Error("campaign insert returned no row");
  return row.id;
}

/** Removes a thank-you draft that found nobody to thank. */
export async function deleteEmptyCampaign(tx: Executor, workspaceId: string, campaignId: string) {
  await tx
    .delete(campaign)
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
}

/**
 * Stores one press on a store button. Only a visit that exists (its page
 * view created it) counts, only on a link that is one of the track's
 * buttons, and only once per button; false otherwise.
 */
export async function recordStoreClick(
  workspaceId: string,
  click: {
    listenLinkId: string;
    sessionId: string;
    trackId: string;
    store: string;
    url: string;
    now: Date;
  },
): Promise<boolean> {
  const database = db();
  const [button] = await database
    .select({ position: trackReleaseLink.position })
    .from(trackReleaseLink)
    .where(
      and(
        eq(trackReleaseLink.workspaceId, workspaceId),
        eq(trackReleaseLink.trackId, click.trackId),
        eq(trackReleaseLink.url, click.url),
      ),
    )
    .limit(1);
  if (!button) return false;
  const [session] = await database
    .select({ id: listenSession.id })
    .from(listenSession)
    .where(
      and(
        eq(listenSession.workspaceId, workspaceId),
        eq(listenSession.id, click.sessionId),
        eq(listenSession.listenLinkId, click.listenLinkId),
      ),
    );
  if (!session) return false;
  const inserted = await database
    .insert(releaseClick)
    .values({
      workspaceId,
      listenLinkId: click.listenLinkId,
      listenSessionId: click.sessionId,
      trackId: click.trackId,
      store: click.store,
      url: click.url,
      createdAt: click.now,
    })
    .onConflictDoNothing()
    .returning({ id: releaseClick.id });
  return inserted.length > 0;
}
