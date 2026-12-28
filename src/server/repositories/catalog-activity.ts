import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistPicture,
  artistProfile,
  catalogEvent,
  catalogLink,
  catalogLinkTrack,
  catalogSession,
  catalogSessionTrack,
  catalogTrack,
  contact,
  track,
  type ArtistLinks,
} from "@/server/db/schema";
import type { CatalogDownload } from "@/server/domain/catalog";
import {
  depthPercent,
  isOpenEvent,
  LISTEN_MILESTONES,
  listeningWallClockMs,
  planBeacon,
  type ListenMilestone,
} from "@/server/domain/listening/beacon";
import { heardPercent, planHeard } from "@/server/domain/listening/heard";
import type { WillPlay } from "@/server/domain/listening/feedback";
import { countsAsPlay } from "@/server/domain/listening/play";
import type { BeaconOutcome, BeaconRecord } from "./listen-activity";
import type { DownloadTrackDetails, ListenPageTrack, Transaction } from "./listen-links";
import { trackOnCatalogPage } from "./catalog";

/*
 * What people do on their catalog page. The listening rules apply as they
 * are (planBeacon, ADR-0002): a session starts with a visible page view, depth
 * is listened time, and the artist and bots never count. The numbers stay
 * here and never add to a campaign's.
 */

const IGNORED: BeaconOutcome = { accepted: false, createdSession: false, recordedEvents: [] };

/**
 * The catalog's one place that decides what a play is: a `play_start` that
 * planBeacon accepted, after more than 5 seconds heard (countsAsPlay in
 * domain/listening/play.ts), so catalog plays and campaign plays always mean
 * the same thing.
 */
export function countsAsCatalogPlay(beacon: {
  recorded: readonly ListenMilestone[];
  listenedMs: number;
}): boolean {
  return beacon.recorded.includes("play_start") && countsAsPlay(beacon.listenedMs);
}

/** Locks the link row, so concurrent beacons of one person apply one after the other. */
async function lockLink(tx: Transaction, workspaceId: string, catalogLinkId: string) {
  const [row] = await tx
    .select({ id: catalogLink.id })
    .from(catalogLink)
    .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.id, catalogLinkId)))
    .for("update");
  return row;
}

/** A track that is in the catalog now and not archived, with its length. */
async function catalogTrackOf(tx: Transaction, workspaceId: string, trackId: string) {
  const [row] = await tx
    .select({ trackId: track.id, durationSeconds: track.durationSeconds })
    .from(catalogTrack)
    .innerJoin(
      track,
      and(eq(track.workspaceId, catalogTrack.workspaceId), eq(track.id, catalogTrack.trackId)),
    )
    .where(
      and(
        eq(catalogTrack.workspaceId, workspaceId),
        eq(catalogTrack.trackId, trackId),
        isNull(track.archivedAt),
      ),
    );
  return row;
}

async function findSession(
  tx: Transaction,
  workspaceId: string,
  catalogLinkId: string,
  sessionId: string,
) {
  const [row] = await tx
    .select({ id: catalogSession.id, listenedMs: catalogSession.listenedMs })
    .from(catalogSession)
    .where(
      and(
        eq(catalogSession.workspaceId, workspaceId),
        eq(catalogSession.id, sessionId),
        eq(catalogSession.catalogLinkId, catalogLinkId),
      ),
    );
  return row;
}

/**
 * Applies one beacon from a catalog page, like `recordBeacon` does for a
 * release: the session and the person's totals, and per track the play, the
 * depth and the listened time. A track that is not in the catalog records
 * nothing but the visit.
 */
export async function recordCatalogBeacon(
  workspaceId: string,
  catalogLinkId: string,
  record: BeaconRecord,
): Promise<BeaconOutcome> {
  return db().transaction(async (tx) => {
    if (!(await lockLink(tx, workspaceId, catalogLinkId))) return IGNORED;
    const { claim, now, beacon } = record;
    const found =
      beacon.track === undefined ? undefined : await catalogTrackOf(tx, workspaceId, beacon.track);
    const trackId = found?.trackId ?? null;
    const events = beacon.events.filter(
      (event) => event === "page_view" || (trackId !== null && event !== "soundcloud_open"),
    );
    const session = await findSession(tx, workspaceId, catalogLinkId, claim.sessionId);
    const stored = session
      ? await tx
          .select({ type: catalogEvent.type, trackId: catalogEvent.trackId })
          .from(catalogEvent)
          .where(
            and(
              eq(catalogEvent.workspaceId, workspaceId),
              eq(catalogEvent.catalogSessionId, session.id),
              inArray(catalogEvent.type, [...LISTEN_MILESTONES]),
            ),
          )
      : [];
    const recorded = new Set(
      stored
        .filter((row) => row.trackId === null || row.trackId === trackId)
        .map((row) => row.type as ListenMilestone),
    );
    const [before] =
      session && trackId !== null
        ? await tx
            .select({ listenedMs: catalogSessionTrack.listenedMs })
            .from(catalogSessionTrack)
            .where(
              and(
                eq(catalogSessionTrack.catalogSessionId, session.id),
                eq(catalogSessionTrack.trackId, trackId),
              ),
            )
        : [];
    const beforeMs = before?.listenedMs ?? 0;
    const otherListenedMs = (session?.listenedMs ?? 0) - beforeMs;

    const trackDurationMs = found?.durationSeconds == null ? null : found.durationSeconds * 1000;

    const plan = planBeacon(
      { ...beacon, events },
      {
        sessionExists: session !== undefined,
        recorded,
        sessionListenedMs: beforeMs,
        otherListenedMs,
        issuedAt: claim.issuedAt,
        now,
        trackDurationMs,
      },
    );
    if (!plan.accepted) return IGNORED;
    // Only for the percent below: the catalog has no heat map, so the parts are
    // not kept, and the highest percent wins.
    const heard = planHeard(beacon.heard, {
      played: recorded.has("play_start") || plan.newEvents.includes("play_start"),
      reportedListenedMs: beacon.listenedMs,
      wallClockMs: listeningWallClockMs(claim.issuedAt, now) - otherListenedMs,
      trackDurationMs,
      storedWeightMs: 0,
    });

    if (plan.createSession) {
      await tx.insert(catalogSession).values({
        id: claim.sessionId,
        workspaceId,
        catalogLinkId,
        startedAt: now,
        uaClass: record.uaClass,
        ipHash: record.ipHash,
        lastSeenAt: now,
      });
    }
    const inserted =
      plan.newEvents.length === 0
        ? []
        : await tx
            .insert(catalogEvent)
            .values(
              plan.newEvents.map((type) => ({
                workspaceId,
                catalogSessionId: claim.sessionId,
                type,
                trackId: type === "page_view" ? null : trackId,
                createdAt: now,
              })),
            )
            .onConflictDoNothing()
            .returning({ type: catalogEvent.type });
    const recordedEvents = inserted.map((row) => row.type as ListenMilestone);
    const added = new Set(recordedEvents);
    const played = countsAsCatalogPlay({
      recorded: recordedEvents,
      listenedMs: plan.listenedMs,
    });

    await tx
      .update(catalogSession)
      .set({ listenedMs: otherListenedMs + plan.listenedMs, lastSeenAt: now })
      .where(
        and(eq(catalogSession.workspaceId, workspaceId), eq(catalogSession.id, claim.sessionId)),
      );
    if (trackId !== null && plan.listenedDeltaMs > 0) {
      await tx
        .insert(catalogSessionTrack)
        .values({
          workspaceId,
          catalogSessionId: claim.sessionId,
          trackId,
          listenedMs: plan.listenedMs,
        })
        .onConflictDoUpdate({
          target: [catalogSessionTrack.catalogSessionId, catalogSessionTrack.trackId],
          set: { listenedMs: plan.listenedMs },
        });
    }
    if (trackId !== null && (added.size > 0 || plan.listenedDeltaMs > 0 || heard)) {
      await tx
        .insert(catalogLinkTrack)
        .values({
          workspaceId,
          catalogLinkId,
          trackId,
          plays: played ? 1 : 0,
          maxDepthPercent: Math.max(
            depthPercent([...recorded, ...added]),
            heardPercent(heard, beacon.heardLengthMs ?? trackDurationMs),
          ),
          listenedMs: plan.listenedDeltaMs,
          completedAt: added.has("complete") ? now : null,
        })
        .onConflictDoUpdate({
          target: [catalogLinkTrack.catalogLinkId, catalogLinkTrack.trackId],
          set: {
            plays: sql`${catalogLinkTrack.plays} + excluded.plays`,
            maxDepthPercent: sql`greatest(${catalogLinkTrack.maxDepthPercent}, excluded.max_depth_percent)`,
            listenedMs: sql`${catalogLinkTrack.listenedMs} + excluded.listened_ms`,
            completedAt: sql`coalesce(${catalogLinkTrack.completedAt}, excluded.completed_at)`,
            updatedAt: now,
          },
        });
    }
    // A visit counts as one play, also when it plays several tracks.
    const firstPlay = played && !stored.some((row) => row.type === "play_start");
    const opened = recordedEvents.some(isOpenEvent);
    await tx
      .update(catalogLink)
      .set({
        sessions: plan.createSession ? sql`${catalogLink.sessions} + 1` : undefined,
        plays: firstPlay ? sql`${catalogLink.plays} + 1` : undefined,
        // "New" compares with the start of the latest visit.
        lastVisitAt: plan.createSession ? now : undefined,
        firstViewedAt: opened ? sql`coalesce(${catalogLink.firstViewedAt}, ${now})` : undefined,
        lastActivityAt: now,
      })
      .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.id, catalogLinkId)));
    return { accepted: true, createdSession: plan.createSession, recordedEvents };
  });
}

/** Counts a download in a session a beacon created; a scanner's request counts nothing. */
export async function recordCatalogDownload(
  workspaceId: string,
  catalogLinkId: string,
  sessionId: string,
  trackId: string,
  now: Date,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    if (!(await lockLink(tx, workspaceId, catalogLinkId))) return false;
    if (!(await findSession(tx, workspaceId, catalogLinkId, sessionId))) return false;
    await tx.insert(catalogEvent).values({
      workspaceId,
      catalogSessionId: sessionId,
      type: "download",
      trackId,
      createdAt: now,
    });
    await tx
      .insert(catalogLinkTrack)
      .values({ workspaceId, catalogLinkId, trackId, downloads: 1 })
      .onConflictDoUpdate({
        target: [catalogLinkTrack.catalogLinkId, catalogLinkTrack.trackId],
        set: { downloads: sql`${catalogLinkTrack.downloads} + 1`, updatedAt: now },
      });
    await tx
      .update(catalogLink)
      .set({ downloads: sql`${catalogLink.downloads} + 1`, lastActivityAt: now })
      .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.id, catalogLinkId)));
    return true;
  });
}

/**
 * "Will you play it?" for one track; a later answer replaces the earlier one.
 * Given in a visit a beacon created, the visit records it too, as on a
 * listening page.
 */
export async function saveCatalogAnswer(
  workspaceId: string,
  catalogLinkId: string,
  trackId: string,
  willPlay: WillPlay,
  options: { sessionId: string | null; now: Date },
): Promise<void> {
  const { sessionId, now } = options;
  await db().transaction(async (tx) => {
    await tx
      .insert(catalogLinkTrack)
      .values({ workspaceId, catalogLinkId, trackId, willPlay, answeredAt: now })
      .onConflictDoUpdate({
        target: [catalogLinkTrack.catalogLinkId, catalogLinkTrack.trackId],
        set: { willPlay, answeredAt: now, updatedAt: now },
      });
    if (sessionId !== null && (await findSession(tx, workspaceId, catalogLinkId, sessionId))) {
      await tx.insert(catalogEvent).values({
        workspaceId,
        catalogSessionId: sessionId,
        type: "feedback",
        trackId,
        createdAt: now,
      });
    }
    await tx
      .update(catalogLink)
      .set({ lastActivityAt: now })
      .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.id, catalogLinkId)));
  });
}

/** The person's answers, by track. */
export async function listCatalogAnswers(
  workspaceId: string,
  catalogLinkId: string,
): Promise<Map<string, WillPlay>> {
  const rows = await db()
    .select({ trackId: catalogLinkTrack.trackId, willPlay: catalogLinkTrack.willPlay })
    .from(catalogLinkTrack)
    .where(
      and(
        eq(catalogLinkTrack.workspaceId, workspaceId),
        eq(catalogLinkTrack.catalogLinkId, catalogLinkId),
      ),
    );
  return new Map(
    rows.flatMap((row) => (row.willPlay === null ? [] : [[row.trackId, row.willPlay] as const])),
  );
}

/** A catalog track that is not archived, for the media routes. */
export async function getCatalogTrack(
  workspaceId: string,
  trackId: string,
): Promise<{
  trackId: string;
  artworkUrl: string | null;
  download: "off" | "on" | "after_answer";
  /** Out (release day): no sound or file of it is served any more. */
  out: boolean;
} | null> {
  const [row] = await db()
    .select({
      trackId: track.id,
      artworkUrl: track.artworkUrl,
      download: catalogTrack.download,
      out: sql<boolean>`${track.releasedAt} is not null`,
    })
    .from(catalogTrack)
    .innerJoin(
      track,
      and(eq(track.workspaceId, catalogTrack.workspaceId), eq(track.id, catalogTrack.trackId)),
    )
    .where(
      and(
        eq(catalogTrack.workspaceId, workspaceId),
        eq(catalogTrack.trackId, trackId),
        isNull(track.archivedAt),
      ),
    );
  return row ?? null;
}

export interface CatalogPageTrackRow extends ListenPageTrack {
  status: "unreleased" | "scheduled" | "released";
  download: CatalogDownload;
  addedAt: Date;
  /** Out (release day): shown with its store buttons instead of the player. */
  out: boolean;
}

export interface CatalogPageContent {
  /** In the artist's order; archived tracks are left out. */
  tracks: CatalogPageTrackRow[];
  profileName: string | null;
  artistBio: string | null;
  artistLinks: ArtistLinks;
  artistPictureId: string | null;
  recipient: { name: string; alias: string | null } | null;
}

/** What a person's catalog page shows. */
export async function getCatalogPageContent(
  workspaceId: string,
  contactId: string,
): Promise<CatalogPageContent> {
  const [tracks, [profile], [person]] = await Promise.all([
    db()
      .select({
        trackId: track.id,
        title: track.title,
        version: track.version,
        artistDisplay: track.artistDisplay,
        bpm: track.bpm,
        musicalKey: track.musicalKey,
        genre: track.genre,
        hasArtwork: sql<boolean>`${track.artworkUrl} is not null`,
        durationSeconds: track.durationSeconds,
        highlightSeconds: track.highlightSeconds,
        status: track.status,
        download: catalogTrack.download,
        addedAt: catalogTrack.addedAt,
        out: sql<boolean>`${track.releasedAt} is not null`,
      })
      .from(catalogTrack)
      .innerJoin(
        track,
        and(eq(track.workspaceId, catalogTrack.workspaceId), eq(track.id, catalogTrack.trackId)),
      )
      .where(and(eq(catalogTrack.workspaceId, workspaceId), trackOnCatalogPage))
      .orderBy(catalogTrack.position),
    db()
      .select({
        profileName: artistProfile.displayName,
        artistBio: artistProfile.bio,
        artistLinks: artistProfile.links,
        artistPictureId: artistPicture.publicId,
      })
      .from(artistProfile)
      .leftJoin(artistPicture, eq(artistPicture.workspaceId, artistProfile.workspaceId))
      .where(eq(artistProfile.workspaceId, workspaceId)),
    db()
      .select({ name: contact.name, alias: contact.alias })
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId))),
  ]);
  return {
    tracks,
    profileName: profile?.profileName ?? null,
    artistBio: profile?.artistBio ?? null,
    artistLinks: profile?.artistLinks ?? {},
    artistPictureId: profile?.artistPictureId ?? null,
    recipient: person ?? null,
  };
}

/** The tags a downloaded copy carries, for one catalog track. */
export async function getCatalogDownloadDetails(
  workspaceId: string,
  trackId: string,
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
    .from(catalogTrack)
    .innerJoin(
      track,
      and(eq(track.workspaceId, catalogTrack.workspaceId), eq(track.id, catalogTrack.trackId)),
    )
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, catalogTrack.workspaceId))
    .where(
      and(
        eq(catalogTrack.workspaceId, workspaceId),
        eq(catalogTrack.trackId, trackId),
        isNull(track.archivedAt),
      ),
    );
  if (!row) return null;
  const { artistDisplay, profileName, ...details } = row;
  return { ...details, artist: artistDisplay ?? profileName };
}
