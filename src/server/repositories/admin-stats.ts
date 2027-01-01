import "server-only";
import { and, count, eq, gte, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistPagePart,
  artistPicture,
  listeningLook,
  message,
  session,
  suppression,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { notSampleMessage } from "./sample-data";

const DAY = 86_400_000;

export interface AdminOverview {
  signUps7d: number;
  signUps30d: number;
  activeWorkspaces30d: number;
  emailsSentToday: number;
  emailsSent7d: number;
  bounced7d: number;
  complaints7d: number;
  optOuts7d: number;
  uploadsBytes: number;
}

function startOfUtcDay(moment: Date): Date {
  return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()));
}

async function countWhere(table: typeof user | typeof message, condition: SQL) {
  const [row] = await db().select({ n: count() }).from(table).where(condition);
  return row?.n ?? 0;
}

function sentMessage(condition: SQL): SQL {
  return and(condition, notSampleMessage(message.campaignRecipientId)) as SQL;
}

/** Site-wide counts for the admin overview. Counts only, never content. */
export async function adminOverview(now: Date): Promise<AdminOverview> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const [signUps7d, signUps30d, emailsSentToday, emailsSent7d, bounced7d] = await Promise.all([
    countWhere(user, gte(user.createdAt, ago(7))),
    countWhere(user, gte(user.createdAt, ago(30))),
    // Sample messages were never sent: they stay out of every count.
    countWhere(message, sentMessage(gte(message.sentAt, startOfUtcDay(now)))),
    countWhere(message, sentMessage(gte(message.sentAt, ago(7)))),
    countWhere(message, sentMessage(gte(message.bouncedAt, ago(7)))),
  ]);

  const [optOuts] = await db()
    .select({
      complaints: sql<number>`count(*) filter (where ${suppression.source} = 'complaint')`.mapWith(
        Number,
      ),
      optOuts:
        sql<number>`count(*) filter (where ${suppression.source} in ('unsubscribe_link', 'listening_page'))`.mapWith(
          Number,
        ),
    })
    .from(suppression)
    .where(and(gte(suppression.createdAt, ago(7)), eq(suppression.isSample, false)));

  // Active: a member signed in, or the workspace sent email, in 30 days.
  const active = await db().execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select ${workspaceMember.workspaceId} as id from ${workspaceMember}
      inner join ${session} on ${session.userId} = ${workspaceMember.userId}
      where ${session.createdAt} >= ${ago(30)}
      union
      select ${message.workspaceId} from ${message}
      where ${message.sentAt} >= ${ago(30)} and ${notSampleMessage(message.campaignRecipientId)}
    ) as active
  `);

  const [audio] = await db()
    .select({ total: sql<string>`coalesce(sum(${trackAudio.sizeBytes}), 0)::bigint` })
    .from(trackAudio);
  const [pictures] = await db()
    .select({ total: sql<string>`coalesce(sum(${artistPicture.sizeBytes}), 0)::bigint` })
    .from(artistPicture);
  const [logos] = await db()
    .select({
      total: sql<string>`coalesce(sum(coalesce(${listeningLook.logoSizeBytes}, 0) + coalesce(${listeningLook.backdropSizeBytes}, 0)), 0)::bigint`,
    })
    .from(listeningLook);
  const [parts] = await db()
    .select({ total: sql<string>`coalesce(sum(${artistPagePart.pictureSizeBytes}), 0)::bigint` })
    .from(artistPagePart);

  return {
    signUps7d,
    signUps30d,
    activeWorkspaces30d: active.rows[0]?.n ?? 0,
    emailsSentToday,
    emailsSent7d,
    bounced7d,
    complaints7d: optOuts?.complaints ?? 0,
    optOuts7d: optOuts?.optOuts ?? 0,
    uploadsBytes: [audio, pictures, logos, parts].reduce(
      (sum, row) => sum + Number(row?.total ?? 0),
      0,
    ),
  };
}
