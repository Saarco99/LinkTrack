import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, type Database } from "@/server/db/client";
import {
  artistProfile,
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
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

export type StoreTokenResult =
  { ok: true; expiresAt: Date } | { ok: false; error: "not_found" | "revoked" };

/**
 * Replaces the link's token hash, so a token issued before (a failed send, a
 * copied assisted message) stops working. The expiry counts from now, with the
 * campaign's link lifetime. Revoked links stay revoked. Runs in the caller's
 * transaction when given one (the send job's), else in its own.
 */
export async function storeListenToken(
  workspaceId: string,
  listenLinkId: string,
  token: { hash: string; issuedAt: Date },
  executor?: Executor,
): Promise<StoreTokenResult> {
  if (executor === undefined) {
    return db().transaction((tx) => storeListenToken(workspaceId, listenLinkId, token, tx));
  }
  const [row] = await executor
    .select({ revokedAt: listenLink.revokedAt, expiryDays: campaign.linkExpiryDays })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
    .for("update", { of: listenLink });
  if (!row) return { ok: false, error: "not_found" };
  if (row.revokedAt !== null) return { ok: false, error: "revoked" };

  const expiresAt = listenLinkExpiresAt(token.issuedAt, row.expiryDays);
  await executor
    .update(listenLink)
    .set({ tokenHash: token.hash, tokenIssuedAt: token.issuedAt, expiresAt })
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  return { ok: true, expiresAt };
}

export interface ListenLinkByToken {
  id: string;
  workspaceId: string;
  tokenHash: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  allowDownload: boolean;
}

/**
 * The one lookup that is not scoped to a workspace: a recipient arrives with
 * only the token, and its hash is unique across the instance. Every later
 * query uses the workspace this returns.
 */
export async function findListenLinkByTokenHash(
  tokenHash: string,
): Promise<ListenLinkByToken | null> {
  const [row] = await db()
    .select({
      id: listenLink.id,
      workspaceId: listenLink.workspaceId,
      tokenHash: listenLink.tokenHash,
      expiresAt: listenLink.expiresAt,
      revokedAt: listenLink.revokedAt,
      allowDownload: listenLink.allowDownload,
    })
    .from(listenLink)
    .where(eq(listenLink.tokenHash, tokenHash));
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

export interface StoredAsset {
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
 * One feedback per link: a second submission replaces the first. When the
 * page's session exists, a `feedback` event joins its timeline. Returns null
 * when the link is not in the workspace.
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
      willPlay: input.willPlay ?? null,
      preferredVersion: input.preferredVersion ?? null,
      comment: input.comment ?? null,
      publicCredit: input.publicCredit,
      creditName: input.creditName ?? null,
    };
    const [saved] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId, ...values })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: values })
      // xmax is 0 only for a freshly inserted row.
      .returning({ created: sql<boolean>`(xmax = 0)` });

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
    return { created: saved?.created ?? false };
  });
}
