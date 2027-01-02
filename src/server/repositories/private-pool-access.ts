import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import {
  artistProfile,
  listenerProfile,
  poolBlock,
  poolEntry,
  privatePool,
  privatePoolInvite,
  privatePoolMember,
  privatePoolTrack,
  track,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import { namesTheProfile } from "@/server/domain/pool-chat";
import type { PrivatePoolRole } from "@/server/domain/private-pool";
import { hasPlayableFile } from "./playable-file";
import { ownerShutOutOf } from "./shut-out";
import { isTester, testerCondition } from "./testers";

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Reader = Pick<Transaction, "select">;

/*
 * Private pools (ADR-0012): who is in which one, and what they may hear there.
 * This is the one place that answers it. Every list, page, sound, picture and
 * number of a private pool starts from `poolsOf` or `tracksFor`, and is asked
 * again for every request.
 */

/**
 * Private pools are there for the account, and no admin shut it out, in a
 * query that has `user`. A function, because it reads the setting.
 */
function isLetIn(): SQL {
  const mode = env().PRIVATE_POOLS;
  if (mode === "off") return sql`false`;
  const tries =
    mode === "open"
      ? sql`true`
      : sql`(${user.platformRole} = ${PLATFORM_ADMIN_ROLE} or ${testerCondition("privatePools")})`;
  return sql`${user.emailVerified}
    and ${user.suspendedAt} is null
    and not exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})
    and ${tries}`;
}

export const privatePoolsAreOff = (): boolean => env().PRIVATE_POOLS === "off";

/** Whether somebody may make a pool or join one. */
export async function takesPartNow(userId: string, reader: Reader = db()): Promise<boolean> {
  if (privatePoolsAreOff()) return false;
  const [row] = await reader
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), isLetIn()));
  return row !== undefined;
}

/**
 * Whether an account with this address could take part once it is confirmed.
 * For signing up, when there is no account yet to ask.
 */
export async function privatePoolsAreFor(email: string): Promise<boolean> {
  const mode = env().PRIVATE_POOLS;
  return mode === "open" || (mode === "testers" && (await isTester(email, "privatePools", db())));
}

/**
 * The account in this column of another table takes part. Whoever made a pool
 * or added a track has to as well, or their music would play on where they
 * cannot see it any more.
 */
const takesPart = (userId: PgColumn) => sql`exists (
  select 1 from ${user} where ${user.id} = ${userId} and ${isLetIn()})`;

const isInside = (userId: string) =>
  and(
    eq(privatePoolMember.userId, userId),
    takesPart(privatePoolMember.userId),
    takesPart(privatePool.makerId),
  );

const joinPool = and(
  eq(privatePool.workspaceId, privatePoolMember.workspaceId),
  eq(privatePool.id, privatePoolMember.poolId),
);

/** What somebody is in a pool, in a query that has both tables. */
export const roleInPool = sql<PrivatePoolRole>`case
  when ${privatePool.makerId} = ${privatePoolMember.userId} then 'maker'
  when ${privatePoolMember.isManager} then 'manager'
  else 'member' end`;

function poolsOf(userId: string, which?: SQL, reader: Reader = db()) {
  return reader
    .select({
      id: privatePool.id,
      /** Whose plan it came with, not the workspace of the person who asks. */
      workspaceId: privatePool.workspaceId,
      name: privatePool.name,
      adders: privatePool.adders,
      role: roleInPool,
    })
    .from(privatePoolMember)
    .innerJoin(privatePool, joinPool)
    .where(and(isInside(userId), which));
}
export type PrivatePoolInside = Awaited<ReturnType<typeof poolsOf>>[number];

/** The pool, for somebody who is in it now. Null for everybody else, whether it exists or not. */
export async function findPrivatePool(
  userId: string,
  poolId: string,
  reader?: Reader,
): Promise<PrivatePoolInside | null> {
  const [found] = await poolsOf(userId, eq(privatePool.id, poolId), reader);
  return found ?? null;
}

/** Every pool somebody is in, the one they came to first at the front. */
export const listPrivatePools = (userId: string): Promise<PrivatePoolInside[]> =>
  poolsOf(userId).orderBy(asc(privatePoolMember.joinedAt), asc(privatePool.id));

/** Whoever added it still belongs to the artist whose track it is. */
const adderIsOfTheArtist = sql`exists (
  select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${privatePoolTrack.workspaceId}
    and ${workspaceMember.userId} = ${privatePoolTrack.addedBy})`;

/**
 * An admin took the track out of the pool for everybody, in a query that has
 * `track`. That is about the track, not about one stay.
 */
export const wasTakenOutByAdmin = sql<boolean>`exists (
  select 1 from ${poolEntry}
  where ${poolEntry.workspaceId} = ${track.workspaceId}
    and ${poolEntry.trackId} = ${track.id}
    and ${poolEntry.removedAt} is not null)`;

/**
 * A track in a pool is one of this person's own: they belong to its artist.
 * True as well when somebody else of the artist added it.
 */
export const isOwnTrack = (userId: string | PgColumn) => sql<boolean>`exists (
  select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${privatePoolTrack.workspaceId}
    and ${workspaceMember.userId} = ${userId})`;

/** It came in after what this person has seen of the pool, and is not their own. */
const isNew = sql<boolean>`(${privatePoolTrack.addedAt} > ${privatePoolMember.seenAt}
  and not ${isOwnTrack(privatePoolMember.userId)})`;

/** What everybody in the pool may hear of it, in a query that has `track` and `track_audio`. */
const canBeHeard = () =>
  and(
    takesPart(privatePoolTrack.addedBy),
    adderIsOfTheArtist,
    not(ownerShutOutOf(track.workspaceId)),
    isNull(track.archivedAt),
    hasPlayableFile,
    not(wasTakenOutByAdmin),
  );
const joinTrack = and(
  eq(track.workspaceId, privatePoolTrack.workspaceId),
  eq(track.id, privatePoolTrack.trackId),
);
const joinAudio = and(
  eq(trackAudio.workspaceId, track.workspaceId),
  eq(trackAudio.trackId, track.id),
);

function tracksFor(userId: string, which?: SQL, reader: Reader = db()) {
  return reader
    .select({
      id: privatePoolTrack.id,
      poolId: privatePoolTrack.poolId,
      /** The artist's, which the sound is counted for. */
      workspaceId: privatePoolTrack.workspaceId,
      trackId: privatePoolTrack.trackId,
      /** For that person alone: nobody else reads who added a track (ADR-0012, section 5). */
      isYours: isOwnTrack(privatePoolMember.userId),
      addedAt: privatePoolTrack.addedAt,
      isNew,
      title: track.title,
      version: track.version,
      artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
      /** Both names, which only the server may compare (domain/pool-chat.ts). */
      artistOnTrack: track.artistDisplay,
      artistInProfile: artistProfile.displayName,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
      downloadFile: privatePoolTrack.downloadFile,
      contentType: trackAudio.contentType,
      /** Where the artist keeps the picture. It never leaves the server. */
      artworkUrl: track.artworkUrl,
      audioId: trackAudio.id,
      durationMs: trackAudio.durationMs,
      /** What is sent: the lighter copy, or an upload that is as light. Never the original of another kind. */
      fileKey: sql<string>`coalesce(${trackAudio.streamKey}, ${trackAudio.storageKey})`,
    })
    .from(privatePoolTrack)
    .innerJoin(privatePoolMember, eq(privatePoolMember.poolId, privatePoolTrack.poolId))
    .innerJoin(privatePool, joinPool)
    .innerJoin(track, joinTrack)
    .innerJoin(trackAudio, joinAudio)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, privatePoolTrack.workspaceId))
    .where(and(isInside(userId), which, canBeHeard()));
}
export type PrivateTrack = Awaited<ReturnType<typeof tracksFor>>[number];

/** The track, for somebody who may hear it now. The same null for everything that may not be heard. */
export async function findPrivateTrack(
  userId: string,
  id: string,
  reader?: Reader,
): Promise<PrivateTrack | null> {
  const [found] = await tracksFor(userId, eq(privatePoolTrack.id, id), reader);
  return found ?? null;
}

/** What somebody may hear in a pool now, newest first. */
export const listPrivateTracks = (userId: string, poolId: string): Promise<PrivateTrack[]> =>
  tracksFor(userId, eq(privatePoolTrack.poolId, poolId)).orderBy(
    desc(privatePoolTrack.addedAt),
    desc(privatePoolTrack.id),
  );

/** The same of every pool they are in, in no order. */
export const listAllPrivateTracks = (userId: string): Promise<PrivateTrack[]> => tracksFor(userId);

/** What is new to somebody in all their pools, in no order. */
export const listNewPrivateTracks = async (userId: string): Promise<PrivateTrack[]> =>
  // Every open page of LinkTrack asks this again and again.
  privatePoolsAreOff() ? [] : tracksFor(userId, isNew);

/**
 * The titles of these tracks for a chat with their artist, as far as somebody
 * hears them in a pool now. Once they do not, a title may have become one that
 * nobody knows yet. A track that goes by another name since has none: the chat
 * has the name of the profile.
 */
export async function titlesOfPrivateTracks(
  userId: string,
  trackIds: readonly string[],
): Promise<Map<string, string>> {
  if (trackIds.length === 0) return new Map();
  const heard = await tracksFor(userId, inArray(privatePoolTrack.trackId, [...trackIds]));
  return new Map(
    heard
      .filter((one) => namesTheProfile(one.artistOnTrack, one.artistInProfile))
      .map(({ trackId, title }) => [trackId, title]),
  );
}

/**
 * Takes a track out of every private pool it is in: it is being archived, and
 * restoring it later must not play it to a circle from before.
 */
export async function takeOutOfAllPrivatePools(
  tx: Transaction,
  workspaceId: string,
  trackId: string,
): Promise<void> {
  await tx
    .delete(privatePoolTrack)
    .where(
      and(eq(privatePoolTrack.workspaceId, workspaceId), eq(privatePoolTrack.trackId, trackId)),
    );
}

/**
 * What an open link leads to. Whoever made it is in the pool and may invite
 * now, they and the one who made the pool take part, and its time is not over.
 * Whether the pool takes somebody new is a question of its plan, which
 * services/private-pools.ts asks as well.
 */
export async function findOpenInvitation(tokenHash: string, reader: Reader = db()) {
  const [found] = await reader
    .select({
      id: privatePoolInvite.id,
      poolId: privatePool.id,
      workspaceId: privatePool.workspaceId,
      poolName: privatePool.name,
      inviterId: privatePoolInvite.invitedBy,
      inviter: listenerProfile.publicName,
      forWhom: privatePoolInvite.forWhom,
      createdAt: privatePoolInvite.createdAt,
    })
    .from(privatePoolInvite)
    .innerJoin(
      privatePoolMember,
      and(
        eq(privatePoolMember.poolId, privatePoolInvite.poolId),
        eq(privatePoolMember.userId, privatePoolInvite.invitedBy),
      ),
    )
    .innerJoin(privatePool, joinPool)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolMember.userId))
    .where(
      and(
        eq(privatePoolInvite.tokenHash, tokenHash),
        gt(privatePoolInvite.expiresAt, sql`now()`),
        or(privatePoolMember.isManager, eq(privatePool.makerId, privatePoolMember.userId)),
        takesPart(privatePoolMember.userId),
        takesPart(privatePool.makerId),
      ),
    );
  return found ?? null;
}

export interface PoolNumbers {
  people: number;
  tracks: number;
}

/** How many people are in each of these pools, and how many tracks they can hear. */
export async function countInPrivatePools(
  poolIds: readonly string[],
): Promise<Map<string, PoolNumbers>> {
  if (poolIds.length === 0) return new Map();
  const [members, tracks] = await Promise.all([
    db()
      .select({ poolId: privatePoolMember.poolId, value: count() })
      .from(privatePoolMember)
      .where(inArray(privatePoolMember.poolId, [...poolIds]))
      .groupBy(privatePoolMember.poolId),
    db()
      .select({ poolId: privatePoolTrack.poolId, value: count() })
      .from(privatePoolTrack)
      .innerJoin(track, joinTrack)
      .innerJoin(trackAudio, joinAudio)
      .where(and(inArray(privatePoolTrack.poolId, [...poolIds]), canBeHeard()))
      .groupBy(privatePoolTrack.poolId),
  ]);
  const numberOf = (rows: typeof members, poolId: string) =>
    rows.find((row) => row.poolId === poolId)?.value ?? 0;
  return new Map(
    poolIds.map((poolId) => [
      poolId,
      { people: numberOf(members, poolId), tracks: numberOf(tracks, poolId) },
    ]),
  );
}
