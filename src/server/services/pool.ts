import "server-only";
import { and, count, desc, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  artistProfile,
  poolBlock,
  poolChart,
  poolClip,
  poolCopy,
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
  POOL_REST_DAYS,
  STATEMENT_VERSION,
  getsSecondChance,
  poolTracksAllowed,
  type PutInPoolInput,
} from "@/server/domain/pool";
import {
  POOL_DOWNLOAD_FILES,
  POOL_DOWNLOADS,
  type PoolDownloadFile,
  type PoolDownloads,
} from "@/server/domain/pool-download";
import { clipWindow, cutVersion, firstClipStart, lastClipStart } from "@/server/domain/pool-clip";
import { OLD_FILE_KEPT_MS, uploadVersion } from "@/server/domain/pool-full-track";
import { workspacesWithSameMailbox } from "@/server/repositories/same-mailbox";
import { serveArtwork } from "./listening-media";
import { poolBlockReason } from "./listeners";
import { effectivePlan } from "./plans";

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

/** The copy that the pool plays of a stay's full track, once there is one of its present upload. */
export const copyFits = and(
  eq(poolCopy.workspaceId, poolEntry.workspaceId),
  eq(poolCopy.entryId, poolEntry.id),
  eq(poolCopy.audioId, trackAudio.id),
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
export const isWithheld = sql`(${ownerIsShutOut} or exists (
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

/**
 * Whether the track carries the name of the artist's profile. An artist may
 * use another name that nobody should connect with them, so nothing leads from
 * such a track to the profile, or from the profile to it.
 */
export const hasProfileName = sql<boolean>`(${track.artistDisplay} is null
  or lower(btrim(${track.artistDisplay})) = lower(btrim(${artistProfile.displayName})))`;

const msLeft =
  sql<number>`greatest(0, extract(epoch from ${poolEntry.endsAt} - now()) * 1000)`.mapWith(Number);

/** The plays of a stay, for a query on pool_entry. Those of listeners who left are in its `gone_*` totals. */
export const listensOfStay = sql`from ${poolListen} where ${poolListen.entryId} = ${poolEntry.id} and ${poolListen.played} and not ${poolListen.counted}`;

/** Everybody who played a stay, for the same query. */
export const listenersOfStay = sql<number>`(${poolEntry.goneListeners}
  + (select count(distinct ${poolListen.userId}) ${listensOfStay}))::int`.mapWith(Number);

/** From when on the track of this stay has rested. */
const restsUntil = sql`least(${poolEntry.closedAt}, ${poolEntry.endsAt})
  + make_interval(days => ${POOL_REST_DAYS})`;

/** What `getsSecondChance` asks about a stay, for a query on pool_entry. */
export const lastStay = {
  rests: sql<boolean>`${restsUntil} > now()`,
  // Closed at its end, or after it, is tidying up.
  stayedToItsEnd: sql<boolean>`${poolEntry.endsAt} <= now()
    and coalesce(${poolEntry.closedAt} >= ${poolEntry.endsAt}, true)`,
  takenOutByAdmin: sql<boolean>`${poolEntry.removedAt} is not null`,
  wasSecondChance: poolEntry.secondChance,
  listeners: listenersOfStay,
};

/** The newest stay of its track, which could go in now if it did not rest and there is room. */
export const couldGoInAgain = sql<boolean>`coalesce(${
  and(
    isNull(track.archivedAt),
    hasPlayableFile,
    sql`not ${ownerIsShutOut}`,
    sql`not exists (select 1 from ${poolEntry} as later
    where later.track_id = ${track.id} and later.starts_at > ${poolEntry.startsAt})`,
  ) as SQL
}, false)`;

/** What keeps listeners from hearing a track, whether it is in or not. */
type FileProblem = "no_file" | "preparing" | "failed" | "archived";
export type PoolProblem = "blocked" | "removed" | FileProblem | "resting" | "full";

/** A track that may go in again at once, and how it was in last time. */
export interface SecondChance {
  /** How many people played it. */
  listeners: number;
  genres: Genre[];
  clipStart: number;
  takesMessages: boolean;
  downloads: PoolDownloads;
  downloadFile: PoolDownloadFile;
}

export type PoolStanding =
  | {
      state: "in";
      genres: Genre[];
      endsAt: Date;
      /** The second its short starts at. */
      clipStart: number;
      /** Whether a listener may start a chat from it. */
      takesMessages: boolean;
      /** Who may download it, and which file. */
      downloads: PoolDownloads;
      downloadFile: PoolDownloadFile;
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
      /** With room in the plan it goes in now, one time, without the rest. */
      secondChance: SecondChance | null;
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
      downloads: poolEntry.downloads,
      downloadFile: poolEntry.downloadFile,
      removedReason: poolEntry.removedReason,
      isIn: sql<boolean>`${isIn}`,
      goesOn: sql<boolean>`${stayGoesOn}`,
      restsUntil: sql<Date>`${restsUntil}`.mapWith(poolEntry.endsAt),
      ...lastStay,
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
    const { endsAt, clipStart, takesMessages, downloads, downloadFile } = last;
    return {
      state: "in",
      genres: knownGenres(last.genres),
      endsAt,
      clipStart,
      takesMessages,
      downloads,
      downloadFile,
      silent,
    };
  }
  const secondChance =
    last && getsSecondChance(last)
      ? {
          listeners: last.listeners,
          genres: knownGenres(last.genres),
          clipStart: last.clipStart,
          takesMessages: last.takesMessages,
          downloads: last.downloads,
          downloadFile: last.downloadFile,
        }
      : null;
  if (last?.rests && !secondChance) return refused("resting", { restsUntil: last.restsUntil });
  if (silent) return refused(silent);
  const { allowed, workspaceIds } = await room();
  const full = (await tracksIn(reader, workspaceIds)) >= allowed;
  return refused(full ? "full" : null, { allowed, secondChance });
}

type Out = Extract<PoolStanding, { state: "out" }>;
const refused = (problem: PoolProblem | null, more: Partial<Out> = {}): Out => ({
  state: "out",
  problem,
  reason: null,
  returnsUntil: null,
  restsUntil: null,
  allowed: null,
  secondChance: null,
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
 * Puts a track in the pool. The artist pressed the button and agreed to the
 * statement (`putInPoolSchema`); nothing else ever calls this. The rows of every workspace that
 * shares the allowance are locked, so that two presses at once cannot pass the
 * plan's number, make two entries or take a second chance twice.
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
    if (input.bpm !== undefined || input.musicalKey !== undefined) {
      await tx
        .update(track)
        .set({ bpm: input.bpm, musicalKey: input.musicalKey })
        .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
    }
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
      secondChance: now.secondChance !== null,
      takesMessages: input.takesMessages,
      downloads: input.downloads ?? POOL_DOWNLOADS[0],
      downloadFile: input.downloadFile ?? POOL_DOWNLOAD_FILES[0],
      rightsConfirmedBy: input.userId,
      statementVersion: STATEMENT_VERSION,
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

/**
 * Who may download this track from now on, and which file. A download that
 * runs ends with the next look at this, and so does a yes when it is nobody.
 */
export async function setDownloads(
  workspaceId: string,
  trackId: string,
  choice: { downloads: PoolDownloads; downloadFile: PoolDownloadFile },
): Promise<boolean> {
  const changed = await db()
    .update(poolEntry)
    .set(choice)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), stayGoesOn))
    .returning({ id: poolEntry.id });
  return changed.length > 0;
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
  bpm: number | null;
  musicalKey: string | null;
  /**
   * What the feed plays first. `version` is for `clip` in the address of its
   * sound, and `cut` for when the file of that version is gone.
   */
  clip: { startSeconds: number; seconds: number; version: string; cut: string };
  /** For `full` in the address of the whole track. Another file has another one. */
  fullVersion: string;
  hasArtwork: boolean;
  /** Whether a listener may start a chat with the artist from it. */
  takesMessages: boolean;
  /** Whether a press on the artist's name shows their profile (pool-artists.ts). */
  hasProfile: boolean;
  /** By the database's clock, so a wrong clock on the phone changes nothing. */
  msLeft: number;
}

/** Most points first; with equal points, the track that joined later. */
export const inChartOrder = [
  desc(poolChart.points),
  desc(poolEntry.startsAt),
  sql`${poolEntry.id}`,
];

/**
 * These tracks as listeners see them, without the ones that cannot be heard any
 * more, and in no order. No workspace, address or file name leaves here.
 */
export async function poolTracks(entryIds: readonly string[]): Promise<PoolTrack[]> {
  if (entryIds.length === 0) return [];
  const rows = await db()
    .select({
      track: {
        entryId: poolEntry.id,
        title: track.title,
        version: track.version,
        artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
        genres: poolEntry.genres,
        bpm: track.bpm,
        musicalKey: track.musicalKey,
        released: sql<boolean>`${track.status} = 'released' or ${track.releasedAt} is not null`,
        durationMs: trackAudio.durationMs,
        peaks: trackAudio.peaks,
        hasArtwork: sql<boolean>`${track.artworkUrl} is not null`,
        takesMessages: poolEntry.takesMessages,
        hasProfile: sql<boolean>`coalesce(${artistProfile.showInPool} and ${hasProfileName}, false)`,
        msLeft,
      },
      audioId: trackAudio.id,
      clipStart: poolEntry.clipStartSeconds,
      clipVersion: sql<string | null>`case when ${poolClip.storageKey} is not null
        then ${poolClip.version} end`,
      copyVersion: sql<string | null>`case when ${poolCopy.storageKey} is not null
        then ${poolCopy.version} end`,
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
    .leftJoin(poolCopy, copyFits)
    .where(and(inArray(poolEntry.id, [...entryIds]), canBeHeard));
  return rows.map((row) => {
    const part = clipWindow(row.clipStart, row.track.durationMs);
    const cut = cutVersion(part.startSeconds, row.audioId);
    return {
      ...row.track,
      genres: knownGenres(row.track.genres),
      clip: { ...part, version: row.clipVersion ?? cut, cut },
      fullVersion: row.copyVersion ?? uploadVersion(row.audioId),
    };
  });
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

/** What a listener may hear or see of a stay now, or null. */
export async function openEntry(entryId: string) {
  const [row] = await db()
    .select({
      workspaceId: poolEntry.workspaceId,
      artworkUrl: track.artworkUrl,
      audioId: trackAudio.id,
      streamKey: trackAudio.streamKey,
      storageKey: trackAudio.storageKey,
      durationMs: trackAudio.durationMs,
      clipStart: poolEntry.clipStartSeconds,
      clipKey: poolClip.storageKey,
      clipVersion: poolClip.version,
      copyKey: poolCopy.storageKey,
      copyVersion: poolCopy.version,
      /** Whether pages that opened before the copy was there still get the other file. */
      oldFileKept: sql<boolean>`${poolCopy.storageKey} is null
        or ${poolCopy.createdAt} > now() - make_interval(secs => ${OLD_FILE_KEPT_MS / 1000})`,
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
    .leftJoin(poolCopy, copyFits)
    .where(and(eq(poolEntry.id, entryId), canBeHeard));
  return row ?? null;
}

/** Each one fetches a picture from another host. Several pages of the pool in a minute are fine. */
const artworkLimiter = processState("pool-artwork-limit", () =>
  createRateLimiter({ limit: 200, windowMs: 60_000 }),
);

export const tooMany = () =>
  new Response(null, { status: 429, headers: { "Cache-Control": "no-store" } });

export async function streamPoolArtwork(entryId: string, userId: string): Promise<Response> {
  if (!artworkLimiter.hit(userId).allowed) return tooMany();
  return serveArtwork((await openEntry(entryId))?.artworkUrl ?? null);
}
