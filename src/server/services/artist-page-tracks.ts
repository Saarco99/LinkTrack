import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistProfile, poolClip, poolEntry, track, trackAudio } from "@/server/db/schema";
import type { ListenTrack } from "@/server/domain/artist-page/editor";
import { trackIsOut } from "@/server/domain/artist-page/parts";
import { soundPath } from "@/server/domain/artist-page/view";
import { clipWindow, cutVersion } from "@/server/domain/pool-clip";
import { reportTrackName } from "@/server/domain/release-report";
import { poolIsOff } from "./listeners";
import { canBeHeard, clipFits, hasProfileName } from "./pool";

/**
 * The artist's tracks that have a short now (ADR-0010, section 11), the newest
 * first, and for each whether everybody may hear it: only music that is out,
 * and only under the name that the page has. Asked at every view and for every
 * sound.
 */
export async function listListenTracks(
  workspaceId: string,
  { address, timeZone, now }: { address: string; timeZone: string; now: Date },
): Promise<ListenTrack[]> {
  if (poolIsOff()) return [];
  const rows = await db()
    .select({
      entryId: poolEntry.id,
      track,
      hasProfileName,
      audioId: trackAudio.id,
      durationMs: trackAudio.durationMs,
      clipStart: poolEntry.clipStartSeconds,
      clipVersion: poolClip.version,
      clipKey: poolClip.storageKey,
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
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .leftJoin(poolClip, clipFits)
    .where(and(eq(poolEntry.workspaceId, workspaceId), canBeHeard))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.id));
  return rows.map((row) => {
    const { entryId, audioId } = row;
    const title = reportTrackName(row.track);
    const isOut = trackIsOut(row.track, timeZone, now);
    const missing = !isOut ? "notOut" : !row.hasProfileName ? "otherName" : null;
    const { startSeconds, seconds } = clipWindow(row.clipStart, row.durationMs);
    const version =
      row.clipKey !== null && row.clipVersion !== null
        ? row.clipVersion
        : cutVersion(startSeconds, audioId);
    return {
      trackId: row.track.id,
      title,
      missing,
      heard:
        missing === null
          ? { id: entryId, title, seconds, sound: soundPath(address, entryId, version) }
          : null,
    };
  });
}
