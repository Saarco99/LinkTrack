import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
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
  listenLinkTrack,
  listenSession,
  message,
  release,
  releaseTrack,
  track,
  trackAsset,
  workspace,
  type ArtistLinks,
} from "@/server/db/schema";
import { answeredQuestion, type WillPlay } from "@/server/domain/listening/feedback";
import type { FeedbackInput } from "@/server/domain/listening/feedback-input";
import { listenLinkExpiresAt } from "@/server/domain/listening/links";
import { bestWillPlay } from "@/server/domain/listening/release";
import { writtenAnswers, type OwnAnswer, type PageQuestion } from "@/server/domain/page-questions";
import type { TrackAssetKind } from "@/server/domain/track-assets";
import { releaseOfCampaign, releaseTrackOfCampaign, tracksOfCampaign } from "./campaign-subject";
import { clearWrittenAnswers, listOwnAnswers, storeOwnAnswers } from "./own-answers";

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

/**
 * Picks one track of a link. A link to a single track is asked without a
 * track, a link to a release with one: an id that is not on this link's
 * release, or a missing one, finds nothing.
 */
function trackOnLink(trackId: string | null) {
  return trackId === null
    ? isNull(campaign.releaseId)
    : and(isNotNull(campaign.releaseId), eq(track.id, trackId));
}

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

export interface ListenPageTrack {
  trackId: string;
  title: string;
  version: string | null;
  /** The track's own artist line; null means the profile's name. */
  artistDisplay: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  hasArtwork: boolean;
  durationSeconds: number | null;
  highlightSeconds: number | null;
}

export interface ListenPageContentTrack extends ListenPageTrack {
  /** Out on release day: nothing private (audio, downloads) is served for it. */
  released: boolean;
}

export interface ListenPageContent {
  /** Null when the link is to a single track. */
  release: { title: string } | null;
  /** In the order they play: one for a single track, 2 to 20 for a release. */
  tracks: ListenPageContentTrack[];
  /** The artist line all the tracks share, else the profile's name. */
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
  const rows = await db()
    .select({
      releaseTitle: release.title,
      trackId: track.id,
      title: track.title,
      version: track.version,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
      artworkUrl: track.artworkUrl,
      durationSeconds: track.durationSeconds,
      highlightSeconds: track.highlightSeconds,
      released: sql<boolean>`${track.releasedAt} is not null`,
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
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(releaseTrack, releaseTrackOfCampaign)
    .innerJoin(track, tracksOfCampaign)
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, listenLink.workspaceId))
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, listenLink.workspaceId))
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
    .orderBy(asc(releaseTrack.position));
  const [row] = rows;
  if (!row) return null;
  const sharedArtist = rows.every(({ artistDisplay }) => artistDisplay === row.artistDisplay)
    ? row.artistDisplay
    : null;
  return {
    release: row.releaseTitle === null ? null : { title: row.releaseTitle },
    tracks: rows.map((item) => ({
      trackId: item.trackId,
      title: item.title,
      version: item.version,
      artistDisplay: item.artistDisplay,
      bpm: item.bpm,
      musicalKey: item.musicalKey,
      genre: item.genre,
      hasArtwork: item.artworkUrl !== null,
      durationSeconds: item.durationSeconds,
      highlightSeconds: item.highlightSeconds,
      released: item.released,
    })),
    artistName: sharedArtist ?? row.profileName,
    artistBio: row.artistBio,
    artistLinks: row.artistLinks ?? {},
    profileName: row.profileName,
    artistPictureId: row.artistPictureId,
    recipient: row.contactName === null ? null : { name: row.contactName, alias: row.contactAlias },
  };
}

/** A track a link plays (see `trackOnLink`), with what the media routes need. */
export async function getLinkTrack(
  workspaceId: string,
  listenLinkId: string,
  trackId: string | null = null,
): Promise<{
  trackId: string;
  artworkUrl: string | null;
  durationSeconds: number | null;
  /**
   * The link is to this one track and it is out (release day): its page is
   * the "Out now" page.
   */
  out: boolean;
  /** The track is out, on any link: nothing private is served for it any more. */
  released: boolean;
} | null> {
  const [row] = await db()
    .select({
      trackId: track.id,
      artworkUrl: track.artworkUrl,
      durationSeconds: track.durationSeconds,
      out: sql<boolean>`(${track.releasedAt} is not null and ${campaign.releaseId} is null)`,
      released: sql<boolean>`${track.releasedAt} is not null`,
    })
    .from(listenLink)
    .innerJoin(campaignRecipient, recipientOfLink)
    .innerJoin(campaign, campaignOfRecipient)
    .leftJoin(releaseTrack, releaseTrackOfCampaign)
    .innerJoin(track, tracksOfCampaign)
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        eq(listenLink.id, listenLinkId),
        trackOnLink(trackId),
      ),
    );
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
  trackId: string | null = null,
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
    .leftJoin(releaseTrack, releaseTrackOfCampaign)
    .innerJoin(track, tracksOfCampaign)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, listenLink.workspaceId))
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        eq(listenLink.id, listenLinkId),
        trackOnLink(trackId),
      ),
    );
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

/** The primary stream asset of each of these tracks that has one. */
export async function listStreamAssets(
  workspaceId: string,
  trackIds: readonly string[],
): Promise<Map<string, StoredAsset>> {
  if (trackIds.length === 0) return new Map();
  const rows = await db()
    .select({
      trackId: trackAsset.trackId,
      id: trackAsset.id,
      kind: trackAsset.kind,
      urlEncrypted: trackAsset.urlEncrypted,
      soundcloudTrackId: trackAsset.soundcloudTrackId,
    })
    .from(trackAsset)
    .where(
      and(
        eq(trackAsset.workspaceId, workspaceId),
        inArray(trackAsset.trackId, [...trackIds]),
        eq(trackAsset.purpose, "stream"),
        eq(trackAsset.isPrimary, true),
      ),
    );
  return new Map(rows.map(({ trackId, ...asset }) => [trackId, asset]));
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

/** Which of these tracks have a download asset, in one query. */
export async function listTracksWithDownloadAsset(
  workspaceId: string,
  trackIds: readonly string[],
): Promise<Set<string>> {
  if (trackIds.length === 0) return new Set();
  const rows = await db()
    .selectDistinct({ trackId: trackAsset.trackId })
    .from(trackAsset)
    .where(
      and(
        eq(trackAsset.workspaceId, workspaceId),
        inArray(trackAsset.trackId, [...trackIds]),
        eq(trackAsset.purpose, "download"),
      ),
    );
  return new Set(rows.map((row) => row.trackId));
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
  /** On a release: the best answer given for any of its tracks. */
  willPlay: WillPlay | null;
  /** On a release: the track they liked best. */
  favoriteTrackId: string | null;
  preferredVersion: string | null;
  comment: string | null;
  /** The question the comment answered; null when it is not known. */
  commentQuestion: string | null;
  publicCredit: boolean;
  creditName: string | null;
  /** To the artist's own questions, also ones the page no longer asks. */
  ownAnswers: OwnAnswer[];
  updatedAt: Date;
}

export async function getFeedback(
  workspaceId: string,
  listenLinkId: string,
): Promise<FeedbackView | null> {
  const [row] = await db()
    .select({
      id: feedback.id,
      rating: feedback.rating,
      willPlay: feedback.willPlay,
      favoriteTrackId: feedback.favoriteTrackId,
      preferredVersion: feedback.preferredVersion,
      comment: feedback.comment,
      commentQuestion: feedback.commentQuestion,
      publicCredit: feedback.publicCredit,
      creditName: feedback.creditName,
      updatedAt: feedback.updatedAt,
    })
    .from(feedback)
    .where(and(eq(feedback.workspaceId, workspaceId), eq(feedback.listenLinkId, listenLinkId)));
  if (!row) return null;
  const { id, ...view } = row;
  return { ...view, ownAnswers: (await listOwnAnswers(workspaceId, [id])).get(id) ?? [] };
}

/**
 * One feedback per link: a second submission replaces the first. Returns
 * null when the link is not in the workspace, and saves nothing when the
 * comment or a written answer is to a question the page does not ask by now.
 */
export async function saveFeedback(
  workspaceId: string,
  listenLinkId: string,
  input: FeedbackInput,
  options: {
    sessionId: string | null;
    now: Date;
    favoriteTrackId?: string | null;
    /** What the page asks for a comment now, and what the browser says it showed. */
    question?: { current: string; shown: string | null };
    /** The artist's own questions the page has now. */
    ownQuestions?: readonly PageQuestion[];
  },
): Promise<{ created: boolean } | "questionChanged" | null> {
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;

    const comment = input.comment ?? null;
    const [saved] = await tx
      .select({
        id: feedback.id,
        comment: feedback.comment,
        commentQuestion: feedback.commentQuestion,
      })
      .from(feedback)
      .where(and(eq(feedback.workspaceId, workspaceId), eq(feedback.listenLinkId, listenLinkId)));
    const commentQuestion = options.question
      ? answeredQuestion(comment, saved ?? null, options.question)
      : null;
    if (commentQuestion === false) return "questionChanged";
    const earlier = saved
      ? ((await listOwnAnswers(workspaceId, [saved.id], tx)).get(saved.id) ?? [])
      : [];
    const written = writtenAnswers(options.ownQuestions ?? [], input.ownAnswers ?? [], earlier);
    if (written === null) return "questionChanged";

    const values = {
      rating: input.rating ?? null,
      preferredVersion: input.preferredVersion ?? null,
      favoriteTrackId: options.favoriteTrackId ?? null,
      comment,
      commentQuestion,
      publicCredit: input.publicCredit,
      creditName: input.creditName ?? null,
      // The form's one tick asks for both (publicCreditHint).
      publicQuote: input.publicCredit,
    };
    // The "Will you play it?" answer has its own one-tap buttons, so a form
    // without it keeps the answer given there.
    const willPlay = input.willPlay === undefined ? {} : { willPlay: input.willPlay };
    const [stored] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId, ...values, ...willPlay })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { ...values, ...willPlay } })
      // xmax is 0 only for a freshly inserted row.
      .returning({ id: feedback.id, created: sql<boolean>`(xmax = 0)` });
    if (!stored) throw new Error("insert returned no row");
    await clearWrittenAnswers(tx, workspaceId, stored.id, written.clear);
    await storeOwnAnswers(tx, workspaceId, stored.id, written.write);

    await recordFeedbackEvent(tx, workspaceId, listenLinkId, options);
    return { created: stored.created };
  });
}

/**
 * The one-tap "Will you play it?" answer. Only that answer changes: a rating
 * or comment given before stays as it was. On a release the answer belongs to
 * one track, and the feedback keeps the best of them for the totals.
 */
export async function saveWillPlay(
  workspaceId: string,
  listenLinkId: string,
  willPlay: WillPlay,
  options: { sessionId: string | null; now: Date; trackId?: string | null },
): Promise<{ created: boolean } | null> {
  const trackId = options.trackId ?? null;
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;
    let answer: WillPlay = willPlay;
    if (trackId !== null) {
      await tx
        .insert(listenLinkTrack)
        .values({ workspaceId, listenLinkId, trackId, willPlay })
        .onConflictDoUpdate({
          target: [listenLinkTrack.listenLinkId, listenLinkTrack.trackId],
          set: { willPlay },
        });
      const answers = await tx
        .select({ willPlay: listenLinkTrack.willPlay })
        .from(listenLinkTrack)
        .where(
          and(
            eq(listenLinkTrack.workspaceId, workspaceId),
            eq(listenLinkTrack.listenLinkId, listenLinkId),
          ),
        );
      answer = bestWillPlay(answers.map((row) => row.willPlay)) ?? willPlay;
    }
    const [saved] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId, willPlay: answer })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { willPlay: answer } })
      .returning({ created: sql<boolean>`(xmax = 0)` });
    await recordFeedbackEvent(tx, workspaceId, listenLinkId, { ...options, trackId });
    return { created: saved?.created ?? false };
  });
}

/** One press on 1 to 5 in the list "Sent to you": nothing else of the feedback changes. */
export async function saveRating(
  workspaceId: string,
  listenLinkId: string,
  rating: number,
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
      .values({ workspaceId, listenLinkId, rating })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { rating } })
      .returning({ created: sql<boolean>`(xmax = 0)` });
    await recordFeedbackEvent(tx, workspaceId, listenLinkId, options);
    return { created: saved?.created ?? false };
  });
}

/**
 * One press on a button of an artist's own question. It is kept apart from
 * "Will you play it?": nothing else of the feedback changes.
 */
export async function saveOwnAnswer(
  workspaceId: string,
  listenLinkId: string,
  answer: OwnAnswer,
  options: { sessionId: string | null; now: Date },
): Promise<{ created: boolean } | null> {
  return db().transaction(async (tx) => {
    const [link] = await tx
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
      .for("update");
    if (!link) return null;
    const [stored] = await tx
      .insert(feedback)
      .values({ workspaceId, listenLinkId })
      .onConflictDoUpdate({ target: feedback.listenLinkId, set: { updatedAt: options.now } })
      .returning({ id: feedback.id, created: sql<boolean>`(xmax = 0)` });
    if (!stored) throw new Error("insert returned no row");
    await storeOwnAnswers(tx, workspaceId, stored.id, [answer]);
    await recordFeedbackEvent(tx, workspaceId, listenLinkId, options);
    return { created: stored.created };
  });
}

/** The answers given per track of a release; empty for a single track. */
export async function listTrackAnswers(
  workspaceId: string,
  listenLinkId: string,
): Promise<Map<string, WillPlay>> {
  const rows = await db()
    .select({ trackId: listenLinkTrack.trackId, willPlay: listenLinkTrack.willPlay })
    .from(listenLinkTrack)
    .where(
      and(
        eq(listenLinkTrack.workspaceId, workspaceId),
        eq(listenLinkTrack.listenLinkId, listenLinkId),
      ),
    );
  return new Map(
    rows.flatMap((row) => (row.willPlay === null ? [] : [[row.trackId, row.willPlay] as const])),
  );
}

/**
 * When the page's session exists, a `feedback` event joins its timeline. The
 * link's last activity moves either way.
 */
async function recordFeedbackEvent(
  tx: Transaction,
  workspaceId: string,
  listenLinkId: string,
  options: { sessionId: string | null; now: Date; trackId?: string | null },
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
        trackId: options.trackId ?? null,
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
