import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  sum,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  artistProfile,
  poolBlock,
  poolChart,
  poolClip,
  poolEntry,
  poolListen,
  track,
  trackAudio,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { GENRES, knownGenres, type Genre } from "@/server/domain/genres";
import {
  ENTRY_BYTES_A_DAY,
  LISTENER_BYTES_A_DAY,
  POOL_REST_DAYS,
  poolTracksAllowed,
  type PoolOrder,
  type PutInPoolInput,
} from "@/server/domain/pool";
import { CHART_SIZE } from "@/server/domain/pool-chart";
import { clipWindow, firstClipStart, lastClipStart } from "@/server/domain/pool-clip";
import { workspacesWithSameMailbox } from "@/server/repositories/same-mailbox";
import { counted, serveArtwork, unavailableResponse } from "./listening-media";
import { poolBlockReason } from "./listeners";
import { effectivePlan } from "./plans";
import { audioResponse } from "./track-audio";

/*
 * The track pool (ADR-0007). An artist's queries are scoped by workspace. A
 * listener's name the entry, and only ever see one that is in the pool now, by
 * the database's clock.
 */

export const today = sql`(now() at time zone 'utc')::date`;

/** Neither over nor taken out by the artist, whatever an admin decided. */
export const stayGoesOn = and(isNull(poolEntry.closedAt), gt(poolEntry.endsAt, sql`now()`));

/**
 * The entry's own time; what may be heard also needs `canBeHeard`. A stay
 * starts when it is made. Its start is not asked for: `now()` is when a
 * transaction began, so one that waited for another's lock would not count
 * what the other just put in.
 */
export const isIn = and(stayGoesOn, isNull(poolEntry.removedAt));

/** The lighter copy, or an upload that is as light. The original of anything else stays private. */
export const hasPlayableFile = or(
  sql`${trackAudio.streamKey} is not null`,
  eq(trackAudio.contentType, AUDIO_CONTENT_TYPES.mp3),
);

/** The file of a stay's short, once there is one of its present start and upload. */
export const clipFits = and(
  eq(poolClip.workspaceId, poolEntry.workspaceId),
  eq(poolClip.entryId, poolEntry.id),
  eq(poolClip.audioId, trackAudio.id),
  eq(poolClip.startSeconds, poolEntry.clipStartSeconds),
);

/** The account behind the workspace in this column is suspended, or may not use the pool. */
export const ownerShutOutOf = (workspaceId: PgColumn) => sql<boolean>`exists (
  select 1 from ${workspaceMember} join ${user} on ${user.id} = ${workspaceMember.userId}
  where ${workspaceMember.workspaceId} = ${workspaceId}
    and ${workspaceMember.role} = 'owner'
    and (${user.suspendedAt} is not null
      or exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})))`;
const ownerIsShutOut = ownerShutOutOf(poolEntry.workspaceId);

export const canBeHeard = and(
  isIn,
  isNull(track.archivedAt),
  hasPlayableFile,
  sql`not ${ownerIsShutOut}`,
);

/**
 * An admin's decision may be about the title or the name, so neither shows any
 * more. It is about the track: earlier stays of it are withheld too.
 */
const isWithheld = sql`(${ownerIsShutOut} or exists (
  select 1 from ${poolEntry} as stay
  where stay.track_id = ${track.id} and stay.removed_at is not null))`;

/**
 * What a listener's own lists call a track: as in the pool while it is in, and
 * by its title there once it has left. Null when it is withheld.
 */
export const titleForListener = sql<string | null>`case
  when ${canBeHeard} then ${track.title}
  when ${isWithheld} then null
  else ${poolEntry.title} end`;

/** Once a track has left, only the profile's name: the track's own may name a release nobody knows of yet. */
export const artistForListener = sql<string | null>`case
  when ${canBeHeard} then coalesce(${track.artistDisplay}, ${artistProfile.displayName})
  when ${isWithheld} then null
  else ${artistProfile.displayName} end`;

const msLeft =
  sql<number>`greatest(0, extract(epoch from ${poolEntry.endsAt} - now()) * 1000)`.mapWith(Number);

/** What keeps listeners from hearing a track, whether it is in or not. */
type FileProblem = "no_file" | "preparing" | "failed" | "archived";
export type PoolProblem = "blocked" | "removed" | FileProblem | "resting" | "full";
export type PoolStanding =
  | {
      state: "in";
      genres: Genre[];
      endsAt: Date;
      /** The second its short starts at. */
      clipStart: number;
      /** Whether a listener may start a chat from it. */
      takesMessages: boolean;
      /** Why listeners cannot hear it all the same. Its place stays taken. */
      silent: FileProblem | null;
    }
  | {
      state: "out";
      problem: PoolProblem | null;
      /** What an admin wrote about a track that was taken out, or about a blocked account. */
      reason: string | null;
      /** A track an admin took out would be heard until then, if it is put back. */
      returnsUntil: Date | null;
      /** When a resting track may come back. */
      restsUntil: Date | null;
      /** How many tracks the plan lets in at once; worked out only when nothing else is in the way. */
      allowed: number | null;
    };

type Reader = Pick<ReturnType<typeof db>, "select">;

/** Tracks in the pool now, also those of this person's other free accounts. */
async function tracksIn(reader: Reader, workspaceIds: string[]): Promise<number> {
  const [row] = await reader
    .select({ value: count() })
    .from(poolEntry)
    .where(and(inArray(poolEntry.workspaceId, workspaceIds), isIn));
  return row?.value ?? 0;
}

/** Basic is one free allowance per person, as with storage; a paid plan stands alone. */
async function allowance(workspaceId: string) {
  const plan = await effectivePlan(workspaceId);
  const workspaceIds = [workspaceId];
  if (plan === "basic") {
    for (const other of await workspacesWithSameMailbox(workspaceId)) {
      if ((await effectivePlan(other)) === "basic") workspaceIds.push(other);
    }
  }
  return { allowed: poolTracksAllowed(plan), workspaceIds };
}

async function blockOfOwner(reader: Reader, workspaceId: string) {
  const [row] = await reader
    .select({ reason: poolBlock.reason })
    .from(poolBlock)
    .innerJoin(workspaceMember, eq(workspaceMember.userId, poolBlock.userId))
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.role, "owner")))
    .limit(1);
  return row ?? null;
}

async function standing(
  reader: Reader,
  workspaceId: string,
  trackId: string,
  room: () => Promise<Awaited<ReturnType<typeof allowance>>>,
): Promise<PoolStanding | null> {
  const [found] = await reader
    .select({
      archivedAt: track.archivedAt,
      contentType: trackAudio.contentType,
      playable: sql<boolean>`coalesce(${hasPlayableFile}, false)`,
      streamFailed: sql<boolean>`${trackAudio.streamFailedAt} is not null`,
    })
    .from(track)
    .leftJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .where(
      and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
    );
  if (!found) return null;
  const [last] = await reader
    .select({
      genres: poolEntry.genres,
      endsAt: poolEntry.endsAt,
      clipStart: poolEntry.clipStartSeconds,
      takesMessages: poolEntry.takesMessages,
      removedReason: poolEntry.removedReason,
      isIn: sql<boolean>`${isIn}`,
      goesOn: sql<boolean>`${stayGoesOn}`,
      restsUntil: sql<Date>`least(${poolEntry.closedAt}, ${poolEntry.endsAt})
        + make_interval(days => ${POOL_REST_DAYS})`.mapWith(poolEntry.endsAt),
      rests: sql<boolean>`least(${poolEntry.closedAt}, ${poolEntry.endsAt})
        + make_interval(days => ${POOL_REST_DAYS}) > now()`,
    })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  const block = await blockOfOwner(reader, workspaceId);
  if (block) return refused("blocked", { reason: block.reason });
  if (last?.removedReason) {
    const returnsUntil = last.goesOn ? last.endsAt : null;
    return refused("removed", { reason: last.removedReason, returnsUntil });
  }
  const silent = fileProblem(found);
  if (last?.isIn) {
    const { endsAt, clipStart, takesMessages } = last;
    const genres = knownGenres(last.genres);
    return { state: "in", genres, endsAt, clipStart, takesMessages, silent };
  }
  if (last?.rests) return refused("resting", { restsUntil: last.restsUntil });
  if (silent) return refused(silent);
  const { allowed, workspaceIds } = await room();
  const full = (await tracksIn(reader, workspaceIds)) >= allowed;
  return { ...refused(full ? "full" : null), allowed };
}

type Out = Extract<PoolStanding, { state: "out" }>;
const refused = (problem: PoolProblem | null, more: Partial<Out> = {}): Out => ({
  state: "out",
  problem,
  reason: null,
  returnsUntil: null,
  restsUntil: null,
  allowed: null,
  ...more,
});

function fileProblem(found: {
  archivedAt: Date | null;
  contentType: string | null;
  playable: boolean;
  streamFailed: boolean;
}): FileProblem | null {
  if (found.archivedAt !== null) return "archived";
  if (found.contentType === null) return "no_file";
  if (found.playable) return null;
  return found.streamFailed ? "failed" : "preparing";
}

/** Where a track stands with the pool, for its page. Null when there is no such track. */
export async function getPoolStanding(
  workspaceId: string,
  trackId: string,
): Promise<PoolStanding | null> {
  return standing(db(), workspaceId, trackId, () => allowance(workspaceId));
}

/** Whether the track is in the pool now: all that matters while the pool is not open to the artist. */
export async function isInPool(workspaceId: string, trackId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: poolEntry.id })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), isIn));
  return row !== undefined;
}

async function soundOf(reader: Reader, workspaceId: string, trackId: string) {
  const [row] = await reader
    .select({
      title: track.title,
      highlightSeconds: track.highlightSeconds,
      durationMs: trackAudio.durationMs,
      peaks: trackAudio.peaks,
    })
    .from(track)
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return row ?? null;
}

export type PutInPoolResult = { ok: true } | { ok: false; code: PoolProblem | "not_found" };

/**
 * Puts a track in the pool. The artist pressed the button and confirmed the
 * rights; nothing else ever calls this. The rows of every workspace that
 * shares the allowance are locked, so that two presses at once cannot pass the
 * plan's number or make two entries.
 */
export async function putInPool(
  input: { workspaceId: string; trackId: string; userId: string } & PutInPoolInput,
): Promise<PutInPoolResult> {
  const { workspaceId, trackId } = input;
  const room = await allowance(workspaceId);
  return db().transaction(async (tx) => {
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(inArray(workspace.id, room.workspaceIds))
      .orderBy(workspace.id)
      .for("no key update");
    // Whoever presses may be blocked too, not only the workspace's owner.
    if ((await poolBlockReason(input.userId)) !== null) return { ok: false, code: "blocked" };
    const now = await standing(tx, workspaceId, trackId, async () => room);
    if (!now) return { ok: false, code: "not_found" };
    // A second press, or another window: it is in already.
    if (now.state === "in") return { ok: true };
    if (now.problem) return { ok: false, code: now.problem };
    await tx
      .update(poolEntry)
      .set({ closedAt: sql`${poolEntry.endsAt}` })
      .where(
        and(
          eq(poolEntry.workspaceId, workspaceId),
          eq(poolEntry.trackId, trackId),
          isNull(poolEntry.closedAt),
        ),
      );
    const sound = await soundOf(tx, workspaceId, trackId);
    // It has a file, or it would have been refused above.
    if (!sound) return { ok: false, code: "no_file" };
    await tx.insert(poolEntry).values({
      workspaceId,
      trackId,
      title: sound.title,
      genres: input.genres,
      clipStartSeconds: Math.min(
        input.clipStart ?? firstClipStart(sound),
        lastClipStart(sound.durationMs),
      ),
      startsAt: sql`now()`,
      endsAt: sql`now() + make_interval(days => ${input.days})`,
      takesMessages: input.takesMessages,
      rightsConfirmedBy: input.userId,
    });
    return { ok: true };
  });
}

/**
 * "Take out now". It counts from the next request on, for every listener. A
 * track an admin took out can be closed too, so that it stays out when the
 * admin decides again.
 */
export async function takeOutOfPool(workspaceId: string, trackId: string): Promise<void> {
  await db()
    .update(poolEntry)
    .set({ closedAt: sql`now()` })
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), stayGoesOn));
}

/**
 * Moves the short of a track that is in. The feed plays the new part at
 * once from the lighter copy, until the worker has made its file.
 */
export async function moveClip(
  workspaceId: string,
  trackId: string,
  startSeconds: number,
): Promise<boolean> {
  const sound = await soundOf(db(), workspaceId, trackId);
  if (!sound) return false;
  const rows = await db()
    .update(poolEntry)
    .set({ clipStartSeconds: Math.min(startSeconds, lastClipStart(sound.durationMs)) })
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), isIn))
    .returning({ id: poolEntry.id });
  return rows.length > 0;
}

/** Whether listeners may start a chat from this track. Chats that exist go on. */
export async function setTakesMessages(
  workspaceId: string,
  trackId: string,
  takesMessages: boolean,
): Promise<void> {
  await db()
    .update(poolEntry)
    .set({ takesMessages })
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), stayGoesOn));
}

export interface PoolTrack {
  entryId: string;
  title: string;
  version: string | null;
  /** As on a listening page: what the artist wrote for the track or in Profile, never the account's name. */
  artist: string | null;
  genres: Genre[];
  released: boolean;
  durationMs: number | null;
  peaks: number[] | null;
  highlightSeconds: number | null;
  /** What the feed plays first. With a version, `clip` in the address gives just that part. */
  clip: { startSeconds: number; seconds: number; version: string | null };
  hasArtwork: boolean;
  /** Whether a listener may start a chat with the artist from it. */
  takesMessages: boolean;
  /** By the database's clock, so a wrong clock on the phone changes nothing. */
  msLeft: number;
}

const inGenre = (genre: Genre): SQL => sql`${poolEntry.genres} @> array[${genre}]::text[]`;

export const POOL_PAGE_SIZE = 20;

/** Most points first; with equal points, the track that joined later. */
export const inChartOrder = [
  desc(poolChart.points),
  desc(poolEntry.startsAt),
  sql`${poolEntry.id}`,
];

const ORDER_OF: Record<PoolOrder, SQL[]> = {
  new: [desc(poolEntry.startsAt), sql`${poolEntry.id}`],
  top: inChartOrder,
  ending: [asc(poolEntry.endsAt), sql`${poolEntry.id}`],
};

/** The tracks a listener can hear now. No workspace, address or file name leaves here. */
export async function listPool(options: {
  genre: Genre | null;
  order: PoolOrder;
  page: number;
  /** Only this one, for somebody who comes from their own list. */
  entryId?: string | null;
}): Promise<{ tracks: PoolTrack[]; hasMore: boolean; workedOutAt: Date | null }> {
  const top = options.order === "top";
  const size = top ? CHART_SIZE : POOL_PAGE_SIZE;
  const rows = await db()
    .select({
      track: {
        entryId: poolEntry.id,
        title: track.title,
        version: track.version,
        artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
        genres: poolEntry.genres,
        released: sql<boolean>`${track.status} = 'released' or ${track.releasedAt} is not null`,
        durationMs: trackAudio.durationMs,
        peaks: trackAudio.peaks,
        highlightSeconds: track.highlightSeconds,
        hasArtwork: sql<boolean>`${track.artworkUrl} is not null`,
        takesMessages: poolEntry.takesMessages,
        msLeft,
      },
      clipStart: poolEntry.clipStartSeconds,
      clipVersion: sql<string | null>`case when ${poolClip.storageKey} is not null
        then ${poolClip.version} end`,
      workedOutAt: poolChart.workedOutAt,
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
    .leftJoin(poolChart, eq(poolChart.entryId, poolEntry.id))
    .leftJoin(poolClip, clipFits)
    .where(
      and(
        canBeHeard,
        options.genre ? inGenre(options.genre) : undefined,
        options.entryId ? eq(poolEntry.id, options.entryId) : undefined,
        top ? isNotNull(poolChart.points) : undefined,
      ),
    )
    .orderBy(...ORDER_OF[options.order])
    .limit(size + 1)
    .offset(top ? 0 : (options.page - 1) * size);
  return {
    tracks: rows.slice(0, size).map((row) => ({
      ...row.track,
      genres: knownGenres(row.track.genres),
      clip: { ...clipWindow(row.clipStart, row.track.durationMs), version: row.clipVersion },
    })),
    hasMore: !top && rows.length > size,
    workedOutAt: top ? (rows[0]?.workedOutAt ?? null) : null,
  };
}

/** The genres that have a track now, in the order of the list. */
export async function listPoolGenres(): Promise<{ genre: Genre; tracks: number }[]> {
  const genre = sql<string>`unnest(${poolEntry.genres})`.as("genre");
  const inPool = db()
    .select({ genre })
    .from(poolEntry)
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .where(canBeHeard)
    .as("in_pool");
  const rows = await db()
    .select({ genre: inPool.genre, tracks: count() })
    .from(inPool)
    .groupBy(inPool.genre);
  const tracks = new Map(rows.map((row) => [row.genre, row.tracks]));
  return GENRES.flatMap((id) => {
    const found = tracks.get(id);
    return found ? [{ genre: id, tracks: found }] : [];
  });
}

async function openEntry(entryId: string) {
  const [row] = await db()
    .select({
      workspaceId: poolEntry.workspaceId,
      artworkUrl: track.artworkUrl,
      streamKey: trackAudio.streamKey,
      storageKey: trackAudio.storageKey,
      clipKey: poolClip.storageKey,
      clipVersion: poolClip.version,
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
    .leftJoin(poolClip, clipFits)
    .where(and(eq(poolEntry.id, entryId), canBeHeard));
  return row ?? null;
}

async function overTodaysLimit(entryId: string, userId: string): Promise<boolean> {
  const servedToday = async (of: SQL) => {
    const [row] = await db()
      .select({ bytes: sum(poolListen.bytesServed).mapWith(Number) })
      .from(poolListen)
      .where(and(of, eq(poolListen.day, today)));
    return row?.bytes ?? 0;
  };
  const [listener, entry] = await Promise.all([
    servedToday(eq(poolListen.userId, userId)),
    servedToday(eq(poolListen.entryId, entryId)),
  ]);
  return listener >= LISTENER_BYTES_A_DAY || entry >= ENTRY_BYTES_A_DAY;
}

async function addPoolBytes(
  row: { entryId: string; workspaceId: string; userId: string },
  bytes: number,
): Promise<void> {
  await db()
    .insert(poolListen)
    .values({ ...row, day: today, bytesServed: bytes })
    .onConflictDoUpdate({
      target: [poolListen.entryId, poolListen.userId, poolListen.day],
      set: { bytesServed: sql`${poolListen.bytesServed} + excluded.bytes_served` },
    });
}

/**
 * Answers one listener has open. Bytes are added up when an answer ends, so
 * many at once would all pass the day's limit.
 */
const openAnswers = processState("pool-open-answers", () => new Map<string, number>());
/** A browser opens a second one while it jumps, and somebody may have two devices. */
const OPEN_ANSWERS_EACH = 6;
const countOpen = (userId: string, change: 1 | -1) => {
  const now = (openAnswers.get(userId) ?? 0) + change;
  if (now > 0) openAnswers.set(userId, now);
  else openAnswers.delete(userId);
};

/** Each one fetches a picture from another host. Several pages of the pool in a minute are fine. */
const artworkLimiter = processState("pool-artwork-limit", () =>
  createRateLimiter({ limit: 200, windowMs: 60_000 }),
);

const tooMany = () => new Response(null, { status: 429, headers: { "Cache-Control": "no-store" } });

/**
 * Sound of a pool track for a signed-in listener, whom the caller checked. The
 * entry is looked up for every request and again while an answer runs, so its
 * end counts at once. The answer for everything that may not be heard is the
 * same.
 */
export async function streamPoolAudio(input: {
  entryId: string;
  userId: string;
  range: string | null;
  /** Only the short, in the file that the page was told of. */
  clipVersion?: string | null;
}): Promise<Response> {
  const { entryId, userId, clipVersion = null } = input;
  const entry = await openEntry(entryId);
  if (!entry) return unavailableResponse();
  const wanted = clipVersion === null ? (entry.streamKey ?? entry.storageKey) : entry.clipKey;
  // The rest of one part must never come out of another one's file.
  if (wanted === null || (clipVersion !== null && clipVersion !== entry.clipVersion)) {
    return unavailableResponse();
  }
  if ((openAnswers.get(userId) ?? 0) >= OPEN_ANSWERS_EACH) return tooMany();
  if (await overTodaysLimit(entryId, userId)) return tooMany();
  const { workspaceId } = entry;
  const response = await audioResponse(
    { storageKey: wanted, contentType: AUDIO_CONTENT_TYPES.mp3 },
    input.range,
  );
  if (!response.ok) return response;
  countOpen(userId, 1);
  return counted(workspaceId, response, {
    onEnd: async (bytes) => {
      countOpen(userId, -1);
      if (bytes > 0) await addPoolBytes({ entryId, workspaceId, userId }, bytes);
    },
    mayGoOn: async () => {
      const [stillIn, blocked] = await Promise.all([openEntry(entryId), poolBlockReason(userId)]);
      return stillIn !== null && blocked === null;
    },
  });
}

export async function streamPoolArtwork(entryId: string, userId: string): Promise<Response> {
  if (!artworkLimiter.hit(userId).allowed) return tooMany();
  return serveArtwork((await openEntry(entryId))?.artworkUrl ?? null);
}
