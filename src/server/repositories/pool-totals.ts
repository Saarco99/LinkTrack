import "server-only";
import { sql } from "drizzle-orm";
import type { db } from "@/server/db/client";
import { poolDownload, poolEntry, poolListen, poolReaction } from "@/server/db/schema";
import { HEARD_MOST_PERCENT } from "@/server/domain/pool-reactions";

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/**
 * Adds what one listener did to the plain totals of each stay, just before
 * their rows go (ADR-0007 section 3): everything, or only what they heard. The
 * caller holds their listener side and deletes the rows in the same
 * transaction. The stays are locked by id, so two people who leave at once
 * cannot wait for each other.
 */
export async function keepTotalsOf(
  tx: Transaction,
  userId: string,
  what: "everything" | "heard" = "everything",
): Promise<void> {
  await tx.execute(sql`
    with theirs as (
      select entry_id,
        sum(plays)::int as plays,
        max(heard_most)::int as heard_most,
        max(went_on)::int as went_on,
        sum(likes)::int as likes,
        sum(would_play)::int as would_play,
        max(downloaded)::int as downloaded
      from (
        select entry_id,
          count(*) as plays,
          max((depth >= ${HEARD_MOST_PERCENT})::int) as heard_most,
          max(went_on::int) as went_on,
          0 as likes,
          0 as would_play,
          0 as downloaded
        from ${poolListen}
        where user_id = ${userId} and played and not counted
        group by entry_id
        union all
        select entry_id, 0, 0, 0, (liked_at is not null)::int, (would_play_at is not null)::int, 0
        from ${poolReaction}
        where user_id = ${userId} and ${what === "everything"}
        union all
        select entry_id, 0, 0, 0, 0, 0, 1
        from ${poolDownload}
        where user_id = ${userId} and ${what === "everything"}
      ) as rows
      group by entry_id
    ), stays as (
      select id from ${poolEntry}
      where id in (select entry_id from theirs)
      order by id
      for no key update
    )
    update ${poolEntry} set
      gone_listeners = gone_listeners + (theirs.plays > 0)::int,
      gone_plays = gone_plays + theirs.plays,
      gone_heard_most = gone_heard_most + theirs.heard_most,
      gone_went_on = gone_went_on + theirs.went_on,
      gone_likes = gone_likes + theirs.likes,
      gone_would_play = gone_would_play + theirs.would_play,
      gone_downloaders = gone_downloaders + theirs.downloaded
    from theirs join stays on stays.id = theirs.entry_id
    where ${poolEntry.id} = stays.id
  `);
}
