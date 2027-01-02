import "server-only";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  privatePool,
  privatePoolDownload,
  privatePoolInvite,
  privatePoolLike,
  privatePoolListen,
  privatePoolMember,
} from "@/server/db/schema";
import { listAllPrivateTracks, roleInPool } from "@/server/repositories/private-pool-access";

/**
 * What an account did in private pools, for "Download my data" (ADR-0012,
 * section 5). It goes by the account and not by what they may hear now. Only a
 * track that they can hear now has its title and its artist here: any other may
 * have been given a title since that nobody knows yet.
 */
export async function privatePoolsData(userId: string) {
  const [pools, heard, liked, downloaded, openInvitations, tracks] = await Promise.all([
    db()
      .select({
        name: privatePool.name,
        role: roleInPool,
        joinedAt: privatePoolMember.joinedAt,
        newTracksCountedFrom: privatePoolMember.seenAt,
      })
      .from(privatePoolMember)
      .innerJoin(privatePool, eq(privatePool.id, privatePoolMember.poolId))
      .where(eq(privatePoolMember.userId, userId))
      .orderBy(asc(privatePoolMember.joinedAt), asc(privatePool.id)),
    db()
      .select({
        trackId: privatePoolListen.trackId,
        day: privatePoolListen.day,
        heardPercent: privatePoolListen.depth,
        listenedMs: privatePoolListen.listenedMs,
        countedAsPlay: privatePoolListen.played,
        lastHeardAt: privatePoolListen.heardAt,
        bytesReceived: privatePoolListen.bytesServed,
      })
      .from(privatePoolListen)
      .where(eq(privatePoolListen.userId, userId))
      .orderBy(asc(privatePoolListen.day), asc(privatePoolListen.createdAt)),
    db()
      .select({ trackId: privatePoolLike.trackId, likedAt: privatePoolLike.likedAt })
      .from(privatePoolLike)
      .where(eq(privatePoolLike.userId, userId))
      .orderBy(asc(privatePoolLike.likedAt)),
    db()
      .select({
        trackId: privatePoolDownload.trackId,
        downloadedAt: privatePoolDownload.downloadedAt,
      })
      .from(privatePoolDownload)
      .where(eq(privatePoolDownload.userId, userId))
      .orderBy(asc(privatePoolDownload.downloadedAt), asc(privatePoolDownload.id)),
    db()
      .select({
        pool: privatePool.name,
        forWhom: privatePoolInvite.forWhom,
        createdAt: privatePoolInvite.createdAt,
        worksUntil: privatePoolInvite.expiresAt,
      })
      .from(privatePoolInvite)
      .innerJoin(privatePool, eq(privatePool.id, privatePoolInvite.poolId))
      .where(
        and(eq(privatePoolInvite.invitedBy, userId), gt(privatePoolInvite.expiresAt, sql`now()`)),
      )
      .orderBy(asc(privatePoolInvite.createdAt), asc(privatePoolInvite.id)),
    listAllPrivateTracks(userId),
  ]);
  const canHear = new Map(
    tracks.map(({ trackId, title, artist }) => [trackId, { track: title, artist }]),
  );
  return {
    pools,
    heard: heard.map(({ trackId, day, heardPercent, ...more }) => {
      const named = canHear.get(trackId);
      return named ? { day, heardPercent, ...named, ...more } : { day, heardPercent };
    }),
    liked: liked.map(({ trackId, likedAt }) => ({ ...canHear.get(trackId), likedAt })),
    downloaded: downloaded.map(({ trackId, downloadedAt }) => ({
      ...canHear.get(trackId),
      downloadedAt,
    })),
    openInvitations,
  };
}
