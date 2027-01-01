import "server-only";
import { aliasedTable, and, eq, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  channelAccount,
  poolBlock,
  poolChart,
  poolEntry,
  poolListen,
  poolReaction,
  track,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { knownGenres } from "@/server/domain/genres";
import {
  CHART_DAYS,
  CHART_IS_SHOWN,
  CHART_SIZE,
  chartPlaces,
  chartPoints,
  type ChartPlace,
  type CountedListener,
} from "@/server/domain/pool-chart";
import { HEARD_MOST_PERCENT } from "@/server/domain/pool-reactions";
import { voterMailboxOf } from "@/server/repositories/same-mailbox";
import { poolIsOff } from "./listeners";
import { canBeHeard, inChartOrder, stayGoesOn } from "./pool";

/** The first moment that counts: the start of the day, in UTC, CHART_DAYS - 1 days ago. */
const since = sql`(date_trunc('day', now() at time zone 'UTC') - make_interval(days => ${CHART_DAYS - 1}))`;

const member = aliasedTable(user, "member");

/**
 * Whether the account of `user` counts for the track of `poolEntry`. Left out:
 * everybody in the track's own workspace and every account with a mailbox they
 * sign in with or send from, addresses that are not confirmed, accounts younger
 * than a day, suspended ones, and every account of a mailbox that is blocked.
 */
export const countsForTrack = (mailbox: SQL): SQL | undefined =>
  and(
    eq(user.emailVerified, true),
    isNull(user.suspendedAt),
    lt(user.createdAt, sql`now() - interval '1 day'`),
    sql`not exists (
      select 1 from ${poolBlock}
      join ${user} as ${sql.identifier("member")} on ${member.id} = ${poolBlock.userId}
      where ${voterMailboxOf(member.email)} = ${mailbox})`,
    sql`not exists (
      select 1 from ${workspaceMember}
      join ${user} as ${sql.identifier("member")} on ${member.id} = ${workspaceMember.userId}
      where ${workspaceMember.workspaceId} = ${poolEntry.workspaceId}
        and ${voterMailboxOf(member.email)} = ${mailbox})`,
    sql`not exists (
      select 1 from ${channelAccount}
      where ${channelAccount.workspaceId} = ${poolEntry.workspaceId}
        and ${channelAccount.lastVerifiedAt} is not null
        and ${voterMailboxOf(channelAccount.fromEmail)} = ${mailbox})`,
  );

/**
 * Who counts for which track. Several accounts of one mailbox are one
 * listener. Never reads the totals of listeners who left (`gone_*`): somebody
 * who joins again would count twice.
 */
async function countedListeners(): Promise<CountedListener[]> {
  const mailbox = voterMailboxOf(user.email);
  const heard = db()
    .$with("heard")
    .as(
      db()
        .select({
          entryId: poolListen.entryId,
          userId: poolListen.userId,
          heardMost:
            sql<boolean>`bool_or(${poolListen.played} and ${poolListen.depth} >= ${HEARD_MOST_PERCENT})`.as(
              "heard_most",
            ),
        })
        .from(poolListen)
        .where(
          and(
            gte(poolListen.day, sql`${since}::date`),
            // Rows of earlier stays are kept, and there will be many of them.
            inArray(
              poolListen.entryId,
              db().select({ id: poolEntry.id }).from(poolEntry).where(stayGoesOn),
            ),
          ),
        )
        .groupBy(poolListen.entryId, poolListen.userId)
        // The page reports a play; the bytes are what the server saw itself.
        .having(sql`bool_or(${poolListen.played}) and sum(${poolListen.bytesServed}) > 0`),
    );
  const from = sql`${since} at time zone 'UTC'`;
  return db()
    .with(heard)
    .select({
      entryId: heard.entryId,
      heardMost: sql<boolean>`bool_or(${heard.heardMost})`,
      pressed: sql<boolean>`coalesce(bool_or(${poolReaction.likedAt} >= ${from} or ${poolReaction.wouldPlayAt} >= ${from}), false)`,
    })
    .from(heard)
    .innerJoin(poolEntry, eq(poolEntry.id, heard.entryId))
    .innerJoin(user, eq(user.id, heard.userId))
    .leftJoin(
      poolReaction,
      and(eq(poolReaction.entryId, heard.entryId), eq(poolReaction.userId, heard.userId)),
    )
    .where(countsForTrack(mailbox))
    .groupBy(heard.entryId, mailbox);
}

/** Works the points out again. Returns how many tracks have some, or null while the pool is off. */
export async function workOutPoolChart(): Promise<number | null> {
  if (poolIsOff()) {
    // Old places would be there again on the day the pool opens.
    await db().delete(poolChart);
    return null;
  }
  const points = chartPoints(await countedListeners());
  await db().transaction(async (tx) => {
    const ids = points.map(({ entryId }) => entryId);
    // A track may be deleted while the points are added up.
    const entries =
      ids.length === 0
        ? []
        : await tx
            .select({ id: poolEntry.id, workspaceId: poolEntry.workspaceId })
            .from(poolEntry)
            .where(inArray(poolEntry.id, ids))
            .orderBy(poolEntry.id)
            .for("key share");
    const pointsOf = new Map(points.map((row) => [row.entryId, row.points]));
    const rows = entries.map(({ id, workspaceId }) => ({
      entryId: id,
      workspaceId,
      points: pointsOf.get(id) ?? 0,
      workedOutAt: sql`now()`,
    }));
    await tx.delete(poolChart);
    if (rows.length === 0) return;
    await tx
      .insert(poolChart)
      .values(rows)
      // A second worker did the same a moment ago.
      .onConflictDoUpdate({
        target: poolChart.entryId,
        set: { points: sql`excluded.points`, workedOutAt: sql`excluded.worked_out_at` },
      });
  });
  return points.length;
}

/** The places of the track's stay that runs; none while it has no place in a Top 10, or nobody sees that. */
export async function poolPlaces(workspaceId: string, trackId: string): Promise<ChartPlace[]> {
  if (!CHART_IS_SHOWN || poolIsOff()) return [];
  const [entry] = await db()
    .select({ id: poolEntry.id })
    .from(poolEntry)
    .innerJoin(poolChart, eq(poolChart.entryId, poolEntry.id))
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId), stayGoesOn));
  if (!entry) return [];
  const chart = await tracksInChart();
  return chartPlaces(
    chart.map((row) => ({ ...row, genres: knownGenres(row.genres) })),
    entry.id,
  );
}

/** The stays in the Top 10 of all genres now. */
export async function topTenEntries(): Promise<Set<string>> {
  const chart = await tracksInChart(CHART_SIZE);
  return new Set(chart.map(({ entryId }) => entryId));
}

/** Tracks with points that listeners can hear, the first place first. */
async function tracksInChart(limit?: number) {
  const chart = db()
    .select({ entryId: poolEntry.id, genres: poolEntry.genres })
    .from(poolChart)
    .innerJoin(poolEntry, eq(poolEntry.id, poolChart.entryId))
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .where(canBeHeard)
    .orderBy(...inChartOrder);
  return limit === undefined ? chart : chart.limit(limit);
}
