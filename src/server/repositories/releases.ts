import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  listenLink,
  release,
  releaseTrack,
  track,
  trackAsset,
  trackAudio,
} from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import type { ReleaseInput } from "@/server/domain/releases";
import { releaseTrackOfCampaign, tracksOfCampaign } from "./campaign-subject";
import type { Executor } from "./listen-links";
import { countPeopleWaiting } from "./waiting-messages";

export interface ReleaseSummary {
  id: string;
  title: string;
  archivedAt: Date | null;
  tracks: number;
}

export interface ReleaseTrackView {
  trackId: string;
  title: string;
  version: string | null;
  artworkUrl: string | null;
  durationSeconds: number | null;
  /** Archived in the library; it still plays in the release. */
  isArchived: boolean;
  /** A file or a stream link, so the listening page has something to play. */
  hasAudio: boolean;
  /** See `trackIsReady`. */
  ready: boolean;
}

export interface ReleaseDetails {
  id: string;
  title: string;
  archivedAt: Date | null;
  /** In the order they play. */
  tracks: ReleaseTrackView[];
}

const trackOfRelease = and(
  eq(track.workspaceId, releaseTrack.workspaceId),
  eq(track.id, releaseTrack.trackId),
);

// Spelled out: a select from one table writes its columns without the table
// name, and inside these subqueries a bare "id" would be the audio row's own.
export const trackColumn = (name: string) =>
  sql`${sql.identifier("track")}.${sql.identifier(name)}`;

const hasUpload = (which: SQL = sql`true`) => sql`exists (
  select 1 from ${trackAudio}
  where ${trackAudio.workspaceId} = ${trackColumn("workspace_id")}
    and ${trackAudio.trackId} = ${trackColumn("id")}
    and ${which}
)`;

const hasStreamLink = sql`exists (
  select 1 from ${trackAsset}
  where ${trackAsset.workspaceId} = ${trackColumn("workspace_id")}
    and ${trackAsset.trackId} = ${trackColumn("id")}
    and ${trackAsset.purpose} = 'stream' and ${trackAsset.isPrimary}
)`;

export const trackHasAudio = sql<boolean>`(${hasUpload()} or ${hasStreamLink})`;

// Listeners hear only an MP3 (domain/stream-copy.ts), so an upload whose copy
// could not be made never plays. While the copy is being made it counts.
const canBeHeard = sql`(
  ${trackAudio.contentType} = ${AUDIO_CONTENT_TYPES.mp3}
  or ${trackAudio.streamKey} is not null
  or ${trackAudio.streamFailedAt} is null
)`;

/**
 * Whether people a campaign sends the track to get something from it: it
 * plays, or it is out and its page leads to where it can be heard.
 */
export const trackIsReady = sql<boolean>`(
  ${trackColumn("released_at")} is not null or ${hasUpload(canBeHeard)} or ${hasStreamLink}
)`;

/** A track of a campaign that is not ready to be sent. */
export type SilentTrack = Pick<typeof track.$inferSelect, "id" | "title" | "version">;

/**
 * The campaign's tracks that have nothing to play yet, in the order they
 * play. While there is one, none of its messages can be approved, and an
 * approved one does not leave: it goes back to draft.
 */
export async function listSilentTracks(
  workspaceId: string,
  campaignId: string,
  executor: Executor = db(),
): Promise<SilentTrack[]> {
  return executor
    .select({ id: track.id, title: track.title, version: track.version })
    .from(campaign)
    .leftJoin(releaseTrack, releaseTrackOfCampaign)
    .innerJoin(track, tracksOfCampaign)
    .where(
      and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId), not(trackIsReady)),
    )
    .orderBy(asc(releaseTrack.position));
}

const trackColumns = {
  trackId: track.id,
  title: track.title,
  version: track.version,
  artworkUrl: track.artworkUrl,
  durationSeconds: track.durationSeconds,
  isArchived: sql<boolean>`${track.archivedAt} is not null`,
  hasAudio: trackHasAudio,
  ready: trackIsReady,
};

export async function listReleases(
  workspaceId: string,
  options: { archived: boolean },
): Promise<ReleaseSummary[]> {
  const database = db();
  return database
    .select({
      id: release.id,
      title: release.title,
      archivedAt: release.archivedAt,
      tracks: database.$count(
        releaseTrack,
        and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, release.id)),
      ),
    })
    .from(release)
    .where(
      and(
        eq(release.workspaceId, workspaceId),
        options.archived ? isNotNull(release.archivedAt) : isNull(release.archivedAt),
      ),
    )
    .orderBy(desc(release.updatedAt));
}

export async function getRelease(
  workspaceId: string,
  releaseId: string,
): Promise<ReleaseDetails | null> {
  const database = db();
  const [row] = await database
    .select({ id: release.id, title: release.title, archivedAt: release.archivedAt })
    .from(release)
    .where(and(eq(release.workspaceId, workspaceId), eq(release.id, releaseId)));
  if (!row) return null;
  return { ...row, tracks: await listReleaseTracks(workspaceId, releaseId) };
}

/** The release's tracks in the order they play. */
export async function listReleaseTracks(
  workspaceId: string,
  releaseId: string,
): Promise<ReleaseTrackView[]> {
  return db()
    .select(trackColumns)
    .from(releaseTrack)
    .innerJoin(track, trackOfRelease)
    .where(and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)))
    .orderBy(asc(releaseTrack.position));
}

/** Tracks the editor can add: the artist's own, not archived and not the sample. */
export async function listTracksForRelease(workspaceId: string): Promise<ReleaseTrackView[]> {
  return db()
    .select(trackColumns)
    .from(track)
    .where(
      and(eq(track.workspaceId, workspaceId), isNull(track.archivedAt), eq(track.isSample, false)),
    )
    .orderBy(asc(sql`lower(${track.title})`));
}

/**
 * Whether every track may be in the release: the workspace's own, not the
 * sample, and not archived unless the release already had it.
 */
async function tracksAreUsable(
  executor: Executor,
  workspaceId: string,
  trackIds: readonly string[],
  releaseId: string | null,
): Promise<boolean> {
  const alreadyIn =
    releaseId === null
      ? undefined
      : inArray(
          track.id,
          executor
            .select({ id: releaseTrack.trackId })
            .from(releaseTrack)
            .where(
              and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)),
            ),
        );
  const rows = await executor
    .select({ id: track.id })
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        inArray(track.id, [...trackIds]),
        eq(track.isSample, false),
        or(isNull(track.archivedAt), alreadyIn),
      ),
    );
  return rows.length === new Set(trackIds).size;
}

function trackRows(workspaceId: string, releaseId: string, trackIds: readonly string[]) {
  return trackIds.map((trackId, index) => ({
    workspaceId,
    releaseId,
    trackId,
    position: index + 1,
  }));
}

export type SaveReleaseResult =
  { ok: true; id: string } | { ok: false; error: "not_found" | "track_unavailable" };

/** Not saved yet: these new tracks have nothing to play, and this many people would find that. */
export interface SilentTracksAdded {
  ok: false;
  error: "people_wait";
  people: number;
  silent: string[];
}

/** Tracks that would join the release with nothing to play, by title. */
async function silentNewcomers(
  tx: Executor,
  workspaceId: string,
  releaseId: string,
  trackIds: readonly string[],
): Promise<string[]> {
  const rows = await tx
    .select({ id: track.id, title: track.title })
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        inArray(track.id, [...trackIds]),
        not(trackIsReady),
        notInArray(
          track.id,
          tx
            .select({ id: releaseTrack.trackId })
            .from(releaseTrack)
            .where(
              and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)),
            ),
        ),
      ),
    );
  const position = new Map(trackIds.map((id, index) => [id, index]));
  return rows
    .sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0))
    .map(({ title }) => title);
}

export async function createRelease(
  workspaceId: string,
  input: ReleaseInput,
): Promise<SaveReleaseResult> {
  return db().transaction(async (tx) => {
    if (!(await tracksAreUsable(tx, workspaceId, input.trackIds, null))) {
      return { ok: false, error: "track_unavailable" };
    }
    const [row] = await tx
      .insert(release)
      .values({ workspaceId, title: input.title })
      .returning({ id: release.id });
    if (!row) throw new Error("release insert returned no row");
    await tx.insert(releaseTrack).values(trackRows(workspaceId, row.id, input.trackIds));
    return { ok: true, id: row.id };
  });
}

/**
 * Replaces the title and the track list. Links already sent show the new list
 * at once; what people did with a removed track stays in the statistics,
 * which point at the track and not at its place in the list.
 *
 * A new track with nothing to play, while messages for the release wait, is
 * asked about first: nothing is saved until the artist agreed to at least as
 * many people as wait now (`agreedPeople`).
 */
export async function updateRelease(
  workspaceId: string,
  releaseId: string,
  input: ReleaseInput,
  agreedPeople = 0,
): Promise<SaveReleaseResult | SilentTracksAdded> {
  return db().transaction(async (tx) => {
    // Locked, so two saves replace the list one after the other.
    const [row] = await tx
      .select({ id: release.id })
      .from(release)
      .where(and(eq(release.workspaceId, workspaceId), eq(release.id, releaseId)))
      .for("update");
    if (!row) return { ok: false, error: "not_found" };
    if (!(await tracksAreUsable(tx, workspaceId, input.trackIds, releaseId))) {
      return { ok: false, error: "track_unavailable" };
    }
    const silent = await silentNewcomers(tx, workspaceId, releaseId, input.trackIds);
    if (silent.length > 0) {
      const people = await countPeopleWaiting(tx, workspaceId, { releaseId });
      if (people > agreedPeople) return { ok: false, error: "people_wait", people, silent };
    }
    await tx
      .update(release)
      .set({ title: input.title, updatedAt: new Date() })
      .where(and(eq(release.workspaceId, workspaceId), eq(release.id, releaseId)));
    await tx
      .delete(releaseTrack)
      .where(and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)));
    await tx.insert(releaseTrack).values(trackRows(workspaceId, releaseId, input.trackIds));
    return { ok: true, id: releaseId };
  });
}

export async function setReleaseArchived(
  workspaceId: string,
  releaseId: string,
  archived: boolean,
): Promise<boolean> {
  const updated = await db()
    .update(release)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(release.workspaceId, workspaceId), eq(release.id, releaseId)))
    .returning({ id: release.id });
  return updated.length > 0;
}

/**
 * People whose link to this release still opens: they see every change at
 * once. Someone sent it twice counts once; an erased contact counts per link.
 */
export async function countReleaseLinks(workspaceId: string, releaseId: string): Promise<number> {
  const [row] = await db()
    .select({
      total: sql<number>`count(distinct coalesce(${campaignRecipient.contactId}::text, ${listenLink.id}::text))::int`,
    })
    .from(listenLink)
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
        eq(listenLink.workspaceId, workspaceId),
        eq(campaign.releaseId, releaseId),
        isNotNull(listenLink.tokenIssuedAt),
        isNull(listenLink.revokedAt),
        or(isNull(listenLink.expiresAt), gt(listenLink.expiresAt, sql`now()`)),
      ),
    );
  return row?.total ?? 0;
}

export interface ReleaseChoice {
  id: string;
  title: string;
  tracks: number;
  /** Every track on it is ready to be sent. */
  ready: boolean;
}

/** Releases a new campaign can send. */
export async function listReleaseChoices(workspaceId: string): Promise<ReleaseChoice[]> {
  const [rows, silent] = await Promise.all([
    listReleases(workspaceId, { archived: false }),
    db()
      .selectDistinct({ releaseId: releaseTrack.releaseId })
      .from(releaseTrack)
      .innerJoin(track, trackOfRelease)
      .where(and(eq(releaseTrack.workspaceId, workspaceId), not(trackIsReady))),
  ]);
  const notReady = new Set(silent.map(({ releaseId }) => releaseId));
  return rows
    .map(({ id, title, tracks }) => ({ id, title, tracks, ready: !notReady.has(id) }))
    .sort((a, b) => a.title.localeCompare(b.title));
}
