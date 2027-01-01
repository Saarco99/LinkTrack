import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistPicture, artistProfile, poolEntry, track, trackAudio } from "@/server/db/schema";
import { linksShown, type ShownLink } from "@/server/domain/artist-profile";
import { canBeHeard, hasProfileName } from "./pool";
import { hiddenBy } from "./pool-feed";

/*
 * The artist behind a track in the pool (#367). Only for signed-in listeners,
 * only when the artist turned it on, and only from a track that carries the
 * name of the profile.
 */

/** Another track of the same artist that can be heard now. */
export interface ArtistTrack {
  entryId: string;
  title: string;
  version: string | null;
  bpm: number | null;
  musicalKey: string | null;
  hasArtwork: boolean;
}

export interface ArtistInPool {
  name: string;
  /** For the address of the picture, as on a listening page. */
  pictureId: string | null;
  bio: string | null;
  links: ShownLink[];
  tracks: ArtistTrack[];
}

export interface OwnPoolProfile extends ArtistInPool {
  isShown: boolean;
  /** The covers by entry, from where the artist has them: the pool gives its own to listeners alone. */
  covers: Record<string, string>;
}

const profileColumns = {
  name: artistProfile.displayName,
  bio: artistProfile.bio,
  links: artistProfile.links,
  pictureId: artistPicture.publicId,
};

/** Where a cover comes from is for the artist alone. */
const forListeners = ({
  artworkUrl,
  ...one
}: Awaited<ReturnType<typeof tracksUnderTheName>>[number]): ArtistTrack => ({
  ...one,
  hasArtwork: artworkUrl !== null,
});

/** The newest first. The plan keeps the list short (domain/pool.ts). */
const tracksUnderTheName = (workspaceId: string, only?: SQL) =>
  db()
    .select({
      entryId: poolEntry.id,
      title: track.title,
      version: track.version,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      artworkUrl: track.artworkUrl,
    })
    .from(poolEntry)
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .innerJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .where(and(eq(poolEntry.workspaceId, workspaceId), canBeHeard, hasProfileName, only))
    .orderBy(desc(poolEntry.startsAt), sql`${poolEntry.id}`);

/** Who is behind a track, for a listener who can hear it. Null when nothing is shown. */
export async function artistBehind(userId: string, entryId: string): Promise<ArtistInPool | null> {
  const [found] = await db()
    .select({ workspaceId: poolEntry.workspaceId, trackId: poolEntry.trackId, ...profileColumns })
    .from(poolEntry)
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .innerJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, poolEntry.workspaceId))
    .where(
      and(
        eq(poolEntry.id, entryId),
        canBeHeard,
        eq(artistProfile.showInPool, true),
        hasProfileName,
      ),
    );
  if (!found) return null;
  const { workspaceId, trackId, links, ...about } = found;
  const tracks = await tracksUnderTheName(
    workspaceId,
    sql`${poolEntry.trackId} <> ${trackId} and not ${hiddenBy(userId)}`,
  );
  return { ...about, links: linksShown(links), tracks: tracks.map(forListeners) };
}

/** The artist's own look at it, also before it is on. Null until they have saved a profile. */
export async function poolProfile(workspaceId: string): Promise<OwnPoolProfile | null> {
  const [found] = await db()
    .select({ isShown: artistProfile.showInPool, ...profileColumns })
    .from(artistProfile)
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, artistProfile.workspaceId))
    .where(eq(artistProfile.workspaceId, workspaceId));
  if (!found) return null;
  const { links, ...about } = found;
  const tracks = await tracksUnderTheName(workspaceId);
  return {
    ...about,
    links: linksShown(links),
    tracks: tracks.map(forListeners),
    covers: Object.fromEntries(
      tracks.flatMap((one) => (one.artworkUrl ? [[one.entryId, one.artworkUrl]] : [])),
    ),
  };
}

/** False without a saved profile: there would be nothing to show. */
export async function showProfileInPool(workspaceId: string, on: boolean): Promise<boolean> {
  const changed = await db()
    .update(artistProfile)
    .set({ showInPool: on })
    .where(eq(artistProfile.workspaceId, workspaceId))
    .returning({ workspaceId: artistProfile.workspaceId });
  return changed.length > 0;
}
