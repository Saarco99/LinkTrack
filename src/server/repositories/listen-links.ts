import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type Database } from "@/server/db/client";
import {
  artistPicture,
  artistProfile,
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenLinkToken,
  listenSession,
  message,
  track,
  trackAsset,
  workspace,
  type ArtistLinks,
} from "@/server/db/schema";
import type { FeedbackInput, WillPlay } from "@/server/domain/listening/feedback";
import { listenLinkExpiresAt } from "@/server/domain/listening/links";
import type { TrackAssetKind } from "@/server/domain/track-assets";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** The app's database, or a transaction a caller already holds. */
export type Executor = Database | Transaction;

/** The link and its campaign recipient, joined within one workspace. */
const recipientOfLink = and(
  eq(campaignRecipient.workspaceId, listenLink.workspaceId),
  eq(campaignRecipient.id, listenLink.campaignRecipientId),
);
const campaignOfRecipient = and(
  eq(campaign.workspaceId, campaignRecipient.workspaceId),
  eq(campaign.id, campaignRecipient.campaignId),
);
const trackOfCampaign = and(
  eq(track.workspaceId, campaign.workspaceId),
  eq(track.id, campaign.trackId),
);

/**
 * Of these messages, the ones whose listening link allows downloads. Lists
 * use it to leave out a download count that could only ever be 0.
 */
export async function listDownloadEnabledMessages(
  workspaceId: string,
  messageIds: readonly string[],
): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await db()
    .select({ messageId: message.id })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(listenLink, recipientOfLink)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        inArray(message.id, [...messageIds]),
        eq(listenLink.allowDownload, true),
      ),
    );
  return new Set(rows.map((row) => row.messageId));
}

export type StoreTokenResult =
  { ok: true; expiresAt: Date } | { ok: false; error: "not_found" | "revoked" | "expired" };

/**
 * Adds a token to the link. Tokens issued before stay valid, so the listening
 * and opt-out links of every message already delivered keep working (a
 * follow-up must never break the first email's links). The first token sets
 * the expiry, counted from that moment with the campaign's link lifetime; a
 * later token never extends it. Revoked and expired links get no new token.
 * Runs in the caller's transaction when given one (the send job's), else in
 * its own.
 */
export async function storeListenToken(
  workspaceId: string,
  listenLinkId: string,
  token: { hash: string; issuedAt: Date; messageId?: string },
  executor?: Executor,
): Promise<StoreTokenResult> {
  if (executor === undefined) {
    return db().transaction((tx) => storeListenToken(workspaceId, listenLinkId, token, tx));
  }
  const [row] = await executor
    .select({
      revokedAt: listenLink.revokedAt,
      expiresAt: listenLink.expiresAt,
      expiryDays: campaign.linkExpiryDays,
    })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
    .for("update", { of: listenLink });
  if (!row) return { ok: false, error: "not_found" };
  if (row.revokedAt !== null) return { ok: false, error: "revoked" };
  if (row.expiresAt !== null && row.expiresAt.getTime() <= token.issuedAt.getTime()) {
    return { ok: false, error: "expired" };
  }

  const expiresAt = row.expiresAt ?? listenLinkExpiresAt(token.issuedAt, row.expiryDays);
  await executor.insert(listenLinkToken).values({
    workspaceId,
    listenLinkId,
    tokenHash: token.hash,
    messageId: token.messageId ?? null,
    issuedAt: token.issuedAt,
  });
  await executor
    .update(listenLink)
    .set({ tokenIssuedAt: token.issuedAt, expiresAt })
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  return { ok: true, expiresAt };
}

export interface ListenLinkByToken {
  id: string;
  workspaceId: string;
  campaignRecipientId: string;
  /** The stored hash that matched, for the constant-time comparison. */
  tokenHash: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  allowDownload: boolean;
  /** The campaign asks for a rating and a comment before a download. */
  feedbackBeforeDownload: boolean;
  playLimit: number | null;
  plays: number;
}

/**
 * The one lookup that is not scoped to a workspace: a recipient arrives with
 * only the token, and its hash is unique across the instance. Any token ever
 * issued for the link finds it. Every later query uses the workspace this
 * returns.
 */
export async function findListenLinkByTokenHash(
  tokenHash: string,
): Promise<ListenLinkByToken | null> {
  const [row] = await db()
    .select({
      id: listenLink.id,
      workspaceId: listenLink.workspaceId,
      campaignRecipientId: listenLink.campaignRecipientId,
      tokenHash: listenLinkToken.tokenHash,
      expiresAt: listenLink.expiresAt,
      revokedAt: listenLink.revokedAt,
      allowDownload: listenLink.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: listenLink.playLimit,
      plays: listenLink.plays,
    })
    .from(listenLinkToken)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, listenLinkToken.workspaceId),
        eq(listenLink.id, listenLinkToken.listenLinkId),
      ),
    )
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .where(eq(listenLinkToken.tokenHash, tokenHash));
  return row ?? null;
}

export interface ListenPageContent {
  trackId: string;
  title: string;
  version: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  hasArtwork: boolean;
  durationSeconds: number | null;
  highlightSeconds: number | null;
  /** The track's own artist line, else the profile's name. */
  artistName: string | null;
  artistBio: string | null;
  artistLinks: ArtistLinks;
  /** The profile's own name, which the picture belongs to. */
  profileName: string | null;
  /** The profile picture's public id, when the artist added one. */
  artistPictureId: string | null;
  /** Null once the contact has been erased. */
  recipient: { name: string; alias: string | null } | null;
}

export async function getListenPageContent(
  workspaceId: string,
  listenLinkId: string,
): Promise<ListenPageContent | null> {
  const [row] = await db()
    .select({
      trackId: track.id,
      title: track.title,
      version: track.version,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
      artworkUrl: track.artworkUrl,
      durationSeconds: track.durationSeconds,
      highlightSeconds: track.highlightSeconds,
      artistDisplay: track.artistDisplay,
      profileName: artistProfile.displayName,
      artistBio: artistProfile.bio,
      artistLinks: artistProfile.links,
      artistPictureId: artistPicture.publicId,
      contactName: contact.name,
      contactAlias: contact.alias,
    })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .innerJoin(track, trackOfCampaign)
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, listenLink.workspaceId))
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, listenLink.workspaceId))
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  if (!row) return null;
  return {
    trackId: row.trackId,
    title: row.title,
    version: row.version,
    bpm: row.bpm,
    musicalKey: row.musicalKey,
    genre: row.genre,
    hasArtwork: row.artworkUrl !== null,
    durationSeconds: row.durationSeconds,
    highlightSeconds: row.highlightSeconds,
    artistName: row.artistDisplay ?? row.profileName,
    artistBio: row.artistBio,
    artistLinks: row.artistLinks ?? {},
    profileName: row.profileName,
    artistPictureId: row.artistPictureId,
    recipient: row.contactName === null ? null : { name: row.contactName, alias: row.contactAlias },
  };
}

/** The track a link plays, with what the media routes need. */
export async function getLinkTrack(
  workspaceId: string,
  listenLinkId: string,
): Promise<{ trackId: string; artworkUrl: string | null; durationSeconds: number | null } | null> {
  const [row] = await db()
    .select({
      trackId: track.id,
      artworkUrl: track.artworkUrl,
      durationSeconds: track.durationSeconds,
    })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .innerJoin(track, trackOfCampaign)
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  return row ?? null;
}

/** What a downloaded file is tagged and named with. */
export interface DownloadTrackDetails {
  trackId: string;
  title: string;
  version: string | null;
  /** The track's own artist line, else the profile's name. */
  artist: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
}

export async function getDownloadTrackDetails(
  workspaceId: string,
  listenLinkId: string,
): Promise<DownloadTrackDetails | null> {
  const [row] = await db()
    .select({
      trackId: track.id,
      title: track.title,
      version: track.version,
      artistDisplay: track.artistDisplay,
      profileName: artistProfile.displayName,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
    })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .innerJoin(track, trackOfCampaign)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, listenLink.workspaceId))
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  if (!row) return null;
  const { artistDisplay, profileName, ...details } = row;
  return { ...details, artist: artistDisplay ?? profileName };
}

export interface StoredAsset {
  id: string;
  kind: TrackAssetKind;
  /** Decrypt with purpose "asset-url"; never send it to the browser. */
  urlEncrypted: string;
  soundcloudTrackId: string | null;
}

/** The primary stream asset: the one the listening page plays. */
export async function getStreamAsset(
  workspaceId: string,
  trackId: string,
): Promise<StoredAsset | null> {
  const [row] = await db()
    .select({
      id: trackAsset.id,
      kind: trackAsset.kind,
      urlEncrypted: trackAsset.urlEncrypted,
      soundcloudTrackId: trackAsset.soundcloudTrackId,
    })
    .from(trackAsset)
    .where(
      and(
        eq(trackAsset.workspaceId, workspaceId),
        eq(trackAsset.trackId, trackId),
        eq(trackAsset.purpose, "stream"),
        eq(trackAsset.isPrimary, true),
      ),
    );
  return row ?? null;
}

/** The oldest download asset, when the track has one. */
export async function getDownloadAsset(
  workspaceId: string,
  trackId: string,
): Promise<StoredAsset | null> {
  const [row] = await db()
    .select({
      id: trackAsset.id,
      kind: trackAsset.kind,
      urlEncrypted: trackAsset.urlEncrypted,
      soundcloudTrackId: trackAsset.soundcloudTrackId,
    })
    .from(trackAsset)
    .where(
      and(
        eq(trackAsset.workspaceId, workspaceId),
        eq(trackAsset.trackId, trackId),
        eq(trackAsset.purpose, "download"),
      ),
    )
    .orderBy(asc(trackAsset.createdAt))
    .limit(1);
  return row ?? null;
}

/** The instance owner's own privacy text, or null to show the default one. */
export async function getPrivacyNotice(workspaceId: string): Promise<string | null> {
  const [row] = await db()
    .select({ privacyNotice: workspace.privacyNotice })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.privacyNotice ?? null;
}

export interface FeedbackView {
  rating: number | null;
  willPlay: WillPlay | null;
  preferredVersion: string | null;
  comment: string | null;
  publicCredit: boolean;
  creditName: string | null;
  updatedAt: Date;
}

export async function getFeedback(
  workspaceId: string,
  listenLinkId: string,
): Promise<FeedbackView | null> {
  const [row] = await db()
    .select({
      rating: feedback.rating,
      willPlay: feedback.willPlay,
      preferredVersion: feedback.preferredVersion,
      comment: feedback.comment,
      publicCredit: feedback.publicCredit,
      creditName: feedback.creditName,
      updatedAt: feedback.updatedAt,
    })
    .from(feedback)
    .where(and(eq(feedback.workspaceId, workspaceId), eq(feedback.listenLinkId, listenLinkId)));
  return row ?? null;
}

/**
 * One feedback per link: a second submission replaces the first. Returns
 * null when the link is not in the workspace.
 */
export async function saveFeedback(
  workspaceId: string,
  listenLinkId: string,
  input: FeedbackInput,
  options: { sessionId: string | null; now: Date },
): Promise<{ created: boolean } | null> {
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;

    const values = {
      rating: input.rating ?? null,
      preferredVersion: input.preferredVersion ?? null,
      comment: input.comment ?? null,
      publicCredit: input.publicCredit,
      creditName: input.creditName ?? null,
      // The form's one tick asks for both (publicCreditHint).
      publicQuote: input.publicCredit,
    };
    // The "Will you play it?" answer has its own one-tap buttons, so a form
    // without it keeps the answer given there.
    const willPlay = input.willPlay === undefined ? {} : { willPlay: input.willPlay };
    const [saved] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId, ...values, ...willPlay })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { ...values, ...willPlay } })
      // xmax is 0 only for a freshly inserted row.
      .returning({ created: sql<boolean>`(xmax = 0)` });

    await recordFeedbackEvent(tx, workspaceId, listenLinkId, options);
    return { created: saved?.created ?? false };
  });
}

/**
 * The one-tap "Will you play it?" answer. Only that answer changes: a rating
 * or comment given before stays as it was.
 */
export async function saveWillPlay(
  workspaceId: string,
  listenLinkId: string,
  willPlay: WillPlay,
  options: { sessionId: string | null; now: Date },
): Promise<{ created: boolean } | null> {
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;
    const [saved] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId, willPlay })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { willPlay } })
      .returning({ created: sql<boolean>`(xmax = 0)` });
    await recordFeedbackEvent(tx, workspaceId, listenLinkId, options);
    return { created: saved?.created ?? false };
  });
}

/**
 * When the page's session exists, a `feedback` event joins its timeline. The
 * link's last activity moves either way.
 */
async function recordFeedbackEvent(
  tx: Transaction,
  workspaceId: string,
  listenLinkId: string,
  options: { sessionId: string | null; now: Date },
): Promise<void> {
  if (options.sessionId !== null) {
    const [session] = await tx
      .select({ id: listenSession.id })
      .from(listenSession)
      .where(
        and(
          eq(listenSession.workspaceId, workspaceId),
          eq(listenSession.id, options.sessionId),
          eq(listenSession.listenLinkId, listenLinkId),
        ),
      );
    if (session) {
      await tx.insert(listenEvent).values({
        workspaceId,
        listenSessionId: session.id,
        type: "feedback",
        createdAt: options.now,
      });
    }
  }
  await tx
    .update(listenLink)
    .set({ lastActivityAt: options.now })
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
}

/** Whether anyone in the campaign has a link that allows downloads. */
export async function campaignHasDownloadLinks(
  workspaceId: string,
  campaignId: string,
): Promise<boolean> {
  const [row] = await db()
    .select({ id: listenLink.id })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
        eq(listenLink.allowDownload, true),
      ),
    )
    .limit(1);
  return row !== undefined;
}
