import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistPicture,
  artistProfile,
  auditLog,
  campaign,
  campaignRecipient,
  feedback,
  listenLink,
  listenLinkTrack,
  releaseTrack,
  track,
  trackReportLink,
} from "@/server/db/schema";
import type { SupportCredit } from "@/server/domain/track-report";

export interface ReportLinkByToken {
  id: string;
  workspaceId: string;
  trackId: string;
  /** The stored hash that matched, for the constant-time comparison. */
  tokenHash: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/**
 * Like the listening link lookup, the one query not scoped to a workspace: a
 * visitor arrives with only the token, whose hash is unique on the instance.
 */
export async function findReportLinkByTokenHash(
  tokenHash: string,
): Promise<ReportLinkByToken | null> {
  const [row] = await db()
    .select({
      id: trackReportLink.id,
      workspaceId: trackReportLink.workspaceId,
      trackId: trackReportLink.trackId,
      tokenHash: trackReportLink.tokenHash,
      expiresAt: trackReportLink.expiresAt,
      revokedAt: trackReportLink.revokedAt,
    })
    .from(trackReportLink)
    .where(eq(trackReportLink.tokenHash, tokenHash));
  return row ?? null;
}

export async function insertReportLink(
  workspaceId: string,
  trackId: string,
  values: { tokenHash: string; label: string | null; expiresAt: Date | null; userId: string },
): Promise<{ id: string } | null> {
  return db().transaction(async (tx) => {
    const [trackRow] = await tx
      .select({ id: track.id })
      .from(track)
      // Made-up numbers must never go out as a real report.
      .where(
        and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
      );
    if (!trackRow) return null;
    const [row] = await tx
      .insert(trackReportLink)
      .values({
        workspaceId,
        trackId,
        tokenHash: values.tokenHash,
        label: values.label,
        expiresAt: values.expiresAt,
        createdBy: values.userId,
      })
      .returning({ id: trackReportLink.id });
    if (!row) return null;
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId: values.userId,
      action: "track_report_link.created",
      entity: "track_report_link",
      entityId: row.id,
      meta: { trackId },
    });
    return row;
  });
}

export interface ReportLinkView {
  id: string;
  label: string | null;
  createdAt: Date;
  expiresAt: Date | null;
}

/** Links that were not turned off, newest first. Expired ones are listed too. */
export async function listReportLinks(
  workspaceId: string,
  trackId: string,
): Promise<ReportLinkView[]> {
  return db()
    .select({
      id: trackReportLink.id,
      label: trackReportLink.label,
      createdAt: trackReportLink.createdAt,
      expiresAt: trackReportLink.expiresAt,
    })
    .from(trackReportLink)
    .where(
      and(
        eq(trackReportLink.workspaceId, workspaceId),
        eq(trackReportLink.trackId, trackId),
        isNull(trackReportLink.revokedAt),
      ),
    )
    .orderBy(desc(trackReportLink.createdAt));
}

export async function revokeReportLink(
  workspaceId: string,
  linkId: string,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const revoked = await tx
      .update(trackReportLink)
      .set({ revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(trackReportLink.workspaceId, workspaceId),
          eq(trackReportLink.id, linkId),
          isNull(trackReportLink.revokedAt),
        ),
      )
      .returning({ id: trackReportLink.id });
    if (revoked.length === 0) return false;
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId: userId,
      action: "track_report_link.revoked",
      entity: "track_report_link",
      entityId: linkId,
    });
    return true;
  });
}

export interface ReportTrackHeader {
  title: string;
  version: string | null;
  /** The track's own artist line, else the profile's name. */
  artistName: string | null;
  profileName: string | null;
  artistPictureId: string | null;
}

export async function getReportTrackHeader(
  workspaceId: string,
  trackId: string,
): Promise<ReportTrackHeader | null> {
  const [row] = await db()
    .select({
      title: track.title,
      version: track.version,
      artistDisplay: track.artistDisplay,
      profileName: artistProfile.displayName,
      artistPictureId: artistPicture.publicId,
    })
    .from(track)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, track.workspaceId))
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, track.workspaceId))
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  if (!row) return null;
  return {
    title: row.title,
    version: row.version,
    artistName: row.artistDisplay ?? row.profileName,
    profileName: row.profileName,
    artistPictureId: row.artistPictureId,
  };
}

/**
 * Campaigns that sent this track, alone or in a release. A release it has
 * left counts while somebody heard the track there.
 */
export async function listTrackCampaignIds(
  workspaceId: string,
  trackId: string,
): Promise<string[]> {
  const database = db();
  const onRelease = database
    .select({ id: releaseTrack.releaseId })
    .from(releaseTrack)
    .where(and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.trackId, trackId)));
  const heardIn = database
    .select({ id: campaignRecipient.campaignId })
    .from(listenLinkTrack)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, listenLinkTrack.workspaceId),
        eq(listenLink.id, listenLinkTrack.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .where(and(eq(listenLinkTrack.workspaceId, workspaceId), eq(listenLinkTrack.trackId, trackId)));
  const rows = await database
    .select({ id: campaign.id })
    .from(campaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        or(
          eq(campaign.trackId, trackId),
          inArray(campaign.releaseId, onRelease),
          inArray(campaign.id, heardIn),
        ),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Feedback on this track, sent alone, whose author ticked "Credit me in the artist's
 * support list". Nothing else from feedback may reach a shared report, and
 * an older tick that covered only the name gives only the name.
 * Feedback without a contact is left out: an opt-out could not be checked.
 * So are ratings and words about a release: they are not about this track.
 */
export async function listSupportCredits(
  workspaceId: string,
  trackId: string,
): Promise<SupportCredit[]> {
  const rows = await db()
    .select({
      contactId: campaignRecipient.contactId,
      creditName: feedback.creditName,
      comment: feedback.comment,
      commentQuestion: feedback.commentQuestion,
      rating: feedback.rating,
      willPlay: feedback.willPlay,
      publicQuote: feedback.publicQuote,
      updatedAt: feedback.updatedAt,
    })
    .from(feedback)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, feedback.workspaceId),
        eq(listenLink.id, feedback.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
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
        eq(feedback.workspaceId, workspaceId),
        eq(campaign.trackId, trackId),
        eq(feedback.publicCredit, true),
        isNotNull(campaignRecipient.contactId),
      ),
    );
  return rows.flatMap(({ publicQuote, ...row }) => {
    const creditName = row.creditName?.trim() ?? "";
    if (creditName === "" || row.contactId === null) return [];
    const words = publicQuote
      ? {}
      : { comment: null, commentQuestion: null, rating: null, willPlay: null };
    return [{ ...row, ...words, contactId: row.contactId, creditName }];
  });
}
