import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import {
  artistProfile,
  poolBlock,
  poolChat,
  poolChatBlock,
  poolEntry,
  poolHidden,
  poolNotification,
  poolOutNow,
  poolReaction,
  poolReport,
  track,
  trackReleaseLink,
  user,
  workspace,
} from "@/server/db/schema";
import { CHART_IS_SHOWN } from "@/server/domain/pool-chart";
import { OUT_IS_NEWS_DAYS } from "@/server/domain/pool-news";
import { releaseButtonName } from "@/server/domain/release-day";
import { trackName } from "@/server/domain/tracks";
import { poolIsOff } from "./listeners";
import { artistForListener, canBeHeard, isWithheld, titleForListener } from "./pool";

/*
 * A track that was in the pool comes out (#363). The artist says on the release
 * day form whether listeners may know of it. Then whoever liked it gets one
 * notice in the inbox, and "My tracks" has the store buttons.
 */

const log = logger.child({ component: "pool-out-now" });

type Database = ReturnType<typeof db>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Transaction, "select">;
interface TrackKey {
  workspaceId: string;
  trackId: string;
}

/**
 * Listeners may know that the track of this stay is out. For a query that has
 * the stay and its track, and `poolOutNow` left joined.
 */
const isOutForListeners = sql`(${track.releasedAt} is not null
  and ${poolOutNow.agreedAt} is not null and not ${isWithheld})`;

/** What a listener's own lists call a track: once it is out, as the artist agreed on the form. */
export const titleOnceOut = sql<string | null>`case
  when ${isOutForListeners} and not coalesce(${canBeHeard}, false) then ${poolOutNow.title}
  else ${titleForListener} end`;
export const artistOnceOut = sql<string | null>`case
  when ${isOutForListeners} and not coalesce(${canBeHeard}, false)
    then coalesce(${poolOutNow.artist}, ${artistProfile.displayName})
  else ${artistForListener} end`;

/** The track, for a stay whose listeners may have the store buttons. */
export const outTrackId = sql<string | null>`case when ${isOutForListeners} then ${track.id} end`;

/**
 * A notice that a track is out is there only while that is true. After "Not out
 * yet" it waits, unseen and uncounted, and nobody needs a second one later. One
 * about a place waits in the same way while nobody sees the Top 10.
 */
export const noticeStands = sql`((${CHART_IS_SHOWN} or ${poolNotification.kind} <> 'top_ten')
  and (${poolNotification.kind} <> 'out_now' or exists (
  select 1 from ${poolEntry}
  join ${track} on ${track.id} = ${poolEntry.trackId}
  join ${poolOutNow} on ${poolOutNow.trackId} = ${track.id}
  where ${poolEntry.id} = ${poolNotification.entryId} and ${isOutForListeners})))`;

export interface StoreButton {
  /** The button's place, from 1. */
  store: number;
  /** Null: the page's word for "Listen". */
  label: string | null;
  url: string;
}

/** The store buttons of these tracks, in the artist's order. Ask only with `outTrackId`. */
export async function storeButtonsOf(
  trackIds: readonly (string | null)[],
): Promise<Map<string, StoreButton[]>> {
  const ids = [...new Set(trackIds.filter((id) => id !== null))];
  if (ids.length === 0) return new Map();
  const rows = await db()
    .select({
      trackId: trackReleaseLink.trackId,
      store: trackReleaseLink.position,
      label: trackReleaseLink.label,
      url: trackReleaseLink.url,
    })
    .from(trackReleaseLink)
    .where(inArray(trackReleaseLink.trackId, ids))
    .orderBy(asc(trackReleaseLink.trackId), asc(trackReleaseLink.position));
  const buttons = new Map<string, StoreButton[]>();
  for (const { trackId, store, label, url } of rows) {
    const own = buttons.get(trackId) ?? [];
    own.push({ store, label: releaseButtonName({ url, label }), url });
    buttons.set(trackId, own);
  }
  return buttons;
}

/**
 * Whoever likes the track or would play it, in any of its stays, with the
 * newest one they pressed on. Not who put it away with "Not for me", may not
 * use the pool, or has a block between them and the artist.
 */
async function peopleToTell(
  reader: Reader,
  { workspaceId, trackId }: TrackKey,
): Promise<Map<string, string>> {
  const rows = await reader
    .select({ userId: poolReaction.userId, entryId: poolReaction.entryId })
    .from(poolReaction)
    .innerJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, poolReaction.workspaceId),
        eq(poolEntry.id, poolReaction.entryId),
      ),
    )
    .innerJoin(user, eq(user.id, poolReaction.userId))
    .where(
      and(
        eq(poolEntry.workspaceId, workspaceId),
        eq(poolEntry.trackId, trackId),
        isNull(user.suspendedAt),
        sql`not exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})`,
        sql`not exists (select 1 from ${poolHidden}
          where ${poolHidden.userId} = ${user.id} and ${poolHidden.trackId} = ${poolEntry.trackId})`,
        sql`not exists (select 1 from ${poolChatBlock}
          where ${poolChatBlock.userId} = ${user.id}
            and ${poolChatBlock.workspaceId} = ${poolEntry.workspaceId})`,
        sql`not exists (select 1 from ${poolChat}
          where ${poolChat.listenerUserId} = ${user.id}
            and ${poolChat.workspaceId} = ${poolEntry.workspaceId}
            and num_nonnulls(${poolChat.artistBlockedAt}, ${poolChat.listenerBlockedAt}) > 0)`,
      ),
    )
    .orderBy(asc(poolEntry.startsAt), asc(poolEntry.id));
  return new Map(rows.map(({ userId, entryId }) => [userId, entryId]));
}

export interface ListenersOffer {
  /** What listeners would read. */
  title: string;
  artist: string | null;
  /** How many would get the notice now. */
  listeners: number;
  /** The artist said yes before. */
  agreed: boolean;
  /** How many got it already; null: it did not go out yet. */
  told: number | null;
}

/** What the track is called for listeners, as the artist calls it now. */
async function wordsFor(reader: Reader, { workspaceId, trackId }: TrackKey) {
  const [row] = await reader
    .select({
      title: track.title,
      version: track.version,
      artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
    })
    .from(track)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, track.workspaceId))
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        eq(track.id, trackId),
        eq(track.isSample, false),
        // Only a track that was in the pool, and that no admin took out.
        sql`exists (select 1 from ${poolEntry}
          where ${poolEntry.trackId} = ${track.id} and not ${isWithheld})`,
      ),
    );
  return row ? { title: trackName(row), artist: row.artist } : null;
}

/** For the release day form. Null when there is nobody to ask about. */
export async function listenersOffer(
  workspaceId: string,
  trackId: string,
): Promise<ListenersOffer | null> {
  if (poolIsOff()) return null;
  const key = { workspaceId, trackId };
  const words = await wordsFor(db(), key);
  if (!words) return null;
  const [people, [answer]] = await Promise.all([
    peopleToTell(db(), key),
    db()
      .select({ agreedAt: poolOutNow.agreedAt, told: poolOutNow.told })
      .from(poolOutNow)
      .where(and(eq(poolOutNow.workspaceId, workspaceId), eq(poolOutNow.trackId, trackId))),
  ]);
  return {
    ...words,
    listeners: people.size,
    agreed: answer != null && answer.agreedAt !== null,
    told: answer?.told ?? null,
  };
}

/** Saves what the release day form said about listeners. The caller holds the track. */
export async function saveListenersAnswer(
  tx: Transaction,
  { tell, ...key }: TrackKey & { tell: boolean },
): Promise<void> {
  if (!tell) return takeAnswerBack(tx, key);
  const words = await wordsFor(tx, key);
  if (!words) return;
  const answer = { ...words, agreedAt: sql`now()` };
  await tx
    .insert(poolOutNow)
    .values({ ...key, ...answer })
    .onConflictDoUpdate({
      target: poolOutNow.trackId,
      // Nobody was there to be told the last time, so this yes is about new people.
      set: { ...answer, told: sql`nullif(${poolOutNow.told}, 0)` },
      setWhere: eq(poolOutNow.workspaceId, key.workspaceId),
    });
}

/** The artist's yes ends. Who was told stays, so that nobody is told twice. */
export async function takeAnswerBack(
  tx: Transaction,
  { workspaceId, trackId }: TrackKey,
): Promise<void> {
  await tx
    .update(poolOutNow)
    .set({ agreedAt: null })
    .where(and(eq(poolOutNow.workspaceId, workspaceId), eq(poolOutNow.trackId, trackId)));
}

/** Out, agreed to, not told yet, and nothing is in the way. */
const isDue = and(
  isNotNull(track.releasedAt),
  isNull(track.archivedAt),
  isNotNull(poolOutNow.agreedAt),
  isNull(poolOutNow.told),
  gt(
    sql`greatest(${track.releasedAt}, ${poolOutNow.agreedAt})`,
    sql`now() - make_interval(days => ${OUT_IS_NEWS_DAYS})`,
  ),
  sql`exists (select 1 from ${poolEntry}
    where ${poolEntry.trackId} = ${track.id} and not ${isWithheld})`,
  // Somebody says that there is something wrong with it: decided first.
  sql`not exists (select 1 from ${poolReport}
    join ${poolEntry} on ${poolEntry.id} = ${poolReport.entryId}
    where ${poolEntry.trackId} = ${track.id} and ${poolReport.decidedAt} is null
      and not ${poolReport.aboutMessage})`,
);

const onTrack = and(
  eq(track.workspaceId, poolOutNow.workspaceId),
  eq(track.id, poolOutNow.trackId),
);
const SAVED_AT_ONCE = 500;

/** All notices about one track, or none. Null: another run was faster, or it is not due any more. */
async function tellAbout(key: TrackKey): Promise<number | null> {
  const { workspaceId, trackId } = key;
  return db().transaction(async (tx) => {
    // In the order of the release day form, and accounts after them, as when
    // somebody leaves the pool.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("key share");
    await tx
      .select({ id: track.id })
      .from(track)
      .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)))
      .for("no key update");
    const [due] = await tx
      .select({ trackId: poolOutNow.trackId })
      .from(poolOutNow)
      .innerJoin(track, onTrack)
      .where(and(eq(poolOutNow.trackId, trackId), isDue));
    if (!due) return null;
    const found = [...(await peopleToTell(tx, key)).keys()];
    if (found.length > 0) {
      await tx
        .select({ id: user.id })
        .from(user)
        .where(inArray(user.id, found))
        .orderBy(asc(user.id))
        .for("key share");
    }
    // Again, now that nobody of them can leave: only those who were held.
    const held = new Set(found);
    const people = [...(await peopleToTell(tx, key))].filter(([userId]) => held.has(userId));
    for (let start = 0; start < people.length; start += SAVED_AT_ONCE) {
      await tx
        .insert(poolNotification)
        .values(
          people.slice(start, start + SAVED_AT_ONCE).map(([userId, entryId]) => ({
            userId,
            entryId,
            workspaceId,
            kind: "out_now" as const,
          })),
        )
        .onConflictDoNothing();
    }
    await tx
      .update(poolOutNow)
      .set({ told: people.length })
      .where(and(eq(poolOutNow.workspaceId, workspaceId), eq(poolOutNow.trackId, trackId)));
    return people.length;
  });
}

/**
 * Tells listeners about the tracks that came out, where their artist agreed.
 * Running it again tells nobody twice. Returns how many notices were made.
 */
export async function tellListenersOfReleases(): Promise<number> {
  if (poolIsOff()) return 0;
  const due = await db()
    .select({ workspaceId: poolOutNow.workspaceId, trackId: poolOutNow.trackId })
    .from(poolOutNow)
    .innerJoin(track, onTrack)
    .where(isDue);
  let told = 0;
  for (const key of due) {
    // One track's failure must not stop the others; the next run tries it again.
    try {
      told += (await tellAbout(key)) ?? 0;
    } catch (error) {
      log.error("telling listeners about a release failed", {
        ...key,
        // The error of a query names its values.
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  if (told > 0) log.info("listeners were told that a track is out", { count: told });
  return told;
}
