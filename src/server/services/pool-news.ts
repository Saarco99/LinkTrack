import "server-only";
import { and, count, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import {
  poolBlock,
  poolChat,
  poolEntry,
  poolInboxEmail,
  poolListen,
  poolMessage,
  poolNotification,
  poolReaction,
  track,
  trackAudio,
  poolOutNow,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import {
  artistNewsDue,
  LEAVES_SOON_HOURS,
  LISTENER_NEWS,
  isForListener as isListenerNews,
  messagesToEmail,
  NEWS_DAYS,
  OVER_IS_NEWS_HOURS,
  type PoolNewsKind,
} from "@/server/domain/pool-news";
import { getsSecondChance } from "@/server/domain/pool";
import { CHART_IS_SHOWN } from "@/server/domain/pool-chart";
import { privatePoolsAreOff } from "@/server/repositories/private-pool-access";
import { ownerShutOutOf } from "@/server/repositories/shut-out";
import { poolIsOff, poolIsThereFor } from "./listeners";
import { canBeHeard, couldGoInAgain, lastStay, titleForListener } from "./pool";
import { topTenEntries } from "./pool-chart";
import { chatsAreThereFor, unreadMessages, type ChatReader } from "./pool-chats";
import { noticeStands, storeButtonsOf, type StoreButton } from "./pool-out-now";
import { composeInboxEmail } from "./pool-emails";
import { newPrivateTracks } from "./private-pool-tracks";
import { sendSystemEmail, systemMailEnabled } from "./system-mail";
import { getActiveMembership } from "./workspaces";

/*
 * Notifications about the pool (ADR-0008 section 5): what an hourly job makes,
 * what somebody reads in the inbox, and the daily email that says how much
 * waits there.
 */

export const NEWS_PAGE_SIZE = 20;

export interface PoolNews {
  id: string;
  kind: PoolNewsKind;
  /** Null when the title is withheld from this listener. */
  title: string | null;
  number: number | null;
  /** The artist's own track, or null for news to a listener. */
  trackId: string | null;
  /** The track in the pool, while a listener can hear it. */
  entryId: string | null;
  /** Who made it, for news that it is out. */
  artist: string | null;
  /** Where to find it, for news that it is out. */
  links: StoreButton[];
  at: Date;
  isNew: boolean;
  /** The artist may put this track in again at once, because few people heard it. */
  secondChance: boolean;
}

const isOutNow = eq(poolNotification.kind, "out_now");
const isForListener = inArray(poolNotification.kind, [...LISTENER_NEWS]);

/** The person's own news, the newest first. */
export async function listNews(
  userId: string,
  page: number,
): Promise<{ news: PoolNews[]; hasMore: boolean }> {
  const rows = await db()
    .select({
      id: poolNotification.id,
      kind: poolNotification.kind,
      number: poolNotification.number,
      title: sql<string | null>`case when ${isOutNow} then ${poolOutNow.title}
        when ${isForListener} then ${titleForListener} else ${track.title} end`,
      artist: sql<string | null>`case when ${isOutNow} then ${poolOutNow.artist} end`,
      outTrackId: sql<string | null>`case when ${isOutNow} then ${track.id} end`,
      trackId: sql<string | null>`case when not ${isForListener} then ${track.id} end`,
      entryId: sql<
        string | null
      >`case when ${isForListener} and ${canBeHeard} then ${poolEntry.id} end`,
      at: poolNotification.createdAt,
      isNew: sql<boolean>`${poolNotification.readAt} is null`,
      couldGoInAgain,
      stay: lastStay,
    })
    .from(poolNotification)
    .innerJoin(poolEntry, eq(poolEntry.id, poolNotification.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .leftJoin(poolOutNow, eq(poolOutNow.trackId, track.id))
    .where(and(eq(poolNotification.userId, userId), noticeStands))
    .orderBy(desc(poolNotification.createdAt), desc(poolNotification.id))
    .limit(NEWS_PAGE_SIZE + 1)
    .offset((page - 1) * NEWS_PAGE_SIZE);
  const shown = rows.slice(0, NEWS_PAGE_SIZE);
  const buttons = await storeButtonsOf(shown.map((row) => row.outTrackId));
  const news = shown.map(({ outTrackId, couldGoInAgain: could, stay, ...one }) => ({
    ...one,
    links: buttons.get(outTrackId ?? "") ?? [],
    secondChance: one.kind === "time_over" && could && getsSecondChance(stay),
  }));
  return { news, hasMore: rows.length > NEWS_PAGE_SIZE };
}

/** What came up to this piece of news is read. */
export async function markNewsRead(userId: string, newestId: string): Promise<void> {
  const seen = db()
    .select({ at: poolNotification.createdAt })
    .from(poolNotification)
    .where(and(eq(poolNotification.id, newestId), eq(poolNotification.userId, userId)));
  await db()
    .update(poolNotification)
    .set({ readAt: sql`now()` })
    .where(
      and(
        eq(poolNotification.userId, userId),
        isNull(poolNotification.readAt),
        lte(poolNotification.createdAt, sql`(${seen})`),
      ),
    );
}

export interface InboxCount {
  messages: number;
  notifications: number;
  /** In their private pools. */
  tracks: number;
  /** The server's time in milliseconds: of two answers the later one is right. */
  at: number;
}

/** How much is new in somebody's inbox and private pools, for the numbers at their links. */
export async function countNew(who: ChatReader): Promise<InboxCount> {
  const at = Date.now();
  const [messages, notifications, tracks] = await Promise.all([
    unreadMessages(who),
    unreadNews(who.userId),
    newPrivateTracks(who.userId),
  ]);
  return { messages: messages.length, notifications, tracks: tracks.length, at };
}

async function unreadNews(userId: string): Promise<number> {
  const [row] = await db()
    .select({ value: count() })
    .from(poolNotification)
    .where(and(eq(poolNotification.userId, userId), isNull(poolNotification.readAt), noticeStands));
  return row?.value ?? 0;
}

/** Makes what is due. Null while the pool is off. Running it again adds nothing. */
export async function makePoolNews(): Promise<number | null> {
  if (poolIsOff()) return null;
  return (await tellArtists()) + (await tellListeners());
}

async function tellArtists(): Promise<number> {
  // Only people who are listeners now. Those who left are totals without a
  // name, so one person who clears their listening every day would be a crowd.
  const listeners = sql<number>`(select count(distinct ${poolListen.userId}) from ${poolListen}
    where ${poolListen.entryId} = ${poolEntry.id} and ${poolListen.played} and not ${poolListen.counted})`.mapWith(
    Number,
  );
  const stays = await db()
    .select({
      entryId: poolEntry.id,
      workspaceId: poolEntry.workspaceId,
      ownerId: workspaceMember.userId,
      over: sql<boolean>`${poolEntry.endsAt} <= now()`,
      listeners,
    })
    .from(poolEntry)
    .innerJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, poolEntry.workspaceId),
        eq(workspaceMember.role, "owner"),
      ),
    )
    .where(
      and(
        isNull(poolEntry.removedAt),
        // Not when it was taken out before its time.
        or(isNull(poolEntry.closedAt), sql`${poolEntry.closedAt} >= ${poolEntry.endsAt}`),
        gt(poolEntry.endsAt, sql`now() - make_interval(hours => ${OVER_IS_NEWS_HOURS})`),
        sql`not ${ownerShutOutOf(poolEntry.workspaceId)}`,
      ),
    );
  if (stays.length === 0) return 0;
  const told = await db()
    .select({
      userId: poolNotification.userId,
      entryId: poolNotification.entryId,
      kind: poolNotification.kind,
      number: poolNotification.number,
    })
    .from(poolNotification)
    .where(
      inArray(
        poolNotification.entryId,
        stays.map(({ entryId }) => entryId),
      ),
    );
  const inTopTen = CHART_IS_SHOWN ? await topTenEntries() : new Set<string>();
  const rows = stays.flatMap(({ entryId, workspaceId, ownerId, over, listeners }) =>
    artistNewsDue({
      over,
      inTopTen: inTopTen.has(entryId),
      listeners,
      told: told.flatMap(({ kind, number, ...one }) =>
        one.userId === ownerId && one.entryId === entryId && !isListenerNews(kind)
          ? [{ kind, number }]
          : [],
      ),
    }).map((due) => ({ ...due, userId: ownerId, entryId, workspaceId })),
  );
  return save(rows);
}

/** "A track you liked leaves within a day", to those who pressed before that day. */
async function tellListeners(): Promise<number> {
  const lastDay = sql`${poolEntry.endsAt} - make_interval(hours => ${LEAVES_SOON_HOURS})`;
  const rows = await db()
    .select({
      userId: poolReaction.userId,
      entryId: poolEntry.id,
      workspaceId: poolEntry.workspaceId,
    })
    .from(poolReaction)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReaction.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .innerJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .innerJoin(user, eq(user.id, poolReaction.userId))
    .where(
      and(
        canBeHeard,
        sql`${lastDay} <= now()`,
        sql`least(${poolReaction.likedAt}, ${poolReaction.wouldPlayAt}) < ${lastDay}`,
        isNull(user.suspendedAt),
        sql`not exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})`,
      ),
    );
  return save(rows.map((row) => ({ ...row, kind: "liked_ends" as const })));
}

type NewNews = Pick<
  typeof poolNotification.$inferInsert,
  "userId" | "kind" | "entryId" | "workspaceId" | "number"
>;
const SAVED_AT_ONCE = 500;

/**
 * Leaves out rows whose account, workspace or stay was deleted since they were
 * read. One that is held right now is left out too, and not waited for: the
 * next run has it, if it is still there.
 */
async function save(rows: readonly NewNews[]): Promise<number> {
  let saved = 0;
  for (let start = 0; start < rows.length; start += SAVED_AT_ONCE) {
    const batch = JSON.stringify(rows.slice(start, start + SAVED_AT_ONCE));
    const added = await db().execute(sql`
      insert into ${poolNotification} (user_id, kind, entry_id, workspace_id, number)
      select ${user.id}, due.kind, ${poolEntry.id}, ${workspace.id}, due.number
      from jsonb_to_recordset(${batch}::jsonb) as due(
        "userId" uuid, kind pool_news_kind, "entryId" uuid, "workspaceId" uuid, number integer
      )
      join ${workspace} on ${workspace.id} = due."workspaceId"
      join ${user} on ${user.id} = due."userId"
      join ${poolEntry} on ${poolEntry.workspaceId} = ${workspace.id} and ${poolEntry.id} = due."entryId"
      for key share of ${workspace}, ${user}, ${poolEntry} skip locked
      on conflict do nothing
    `);
    saved += added.rowCount ?? 0;
  }
  return saved;
}

export async function deleteOldNews(): Promise<void> {
  await db()
    .delete(poolNotification)
    .where(lt(poolNotification.createdAt, sql`now() - make_interval(days => ${NEWS_DAYS})`));
}

const notADayAgo = or(
  isNull(poolInboxEmail.lastSentAt),
  lte(poolInboxEmail.lastSentAt, sql`now() - interval '1 day'`),
);

/** People with a message they have not seen, whose last email is a day old and who want one. */
async function peopleToEmail() {
  const { artistReadAt, listenerReadAt, lastMessageAt } = poolChat;
  const readAt = sql`case when ${poolMessage.fromArtist} then ${listenerReadAt} else ${artistReadAt} end`;
  return db()
    .selectDistinct({
      userId: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      emailedAt: poolInboxEmail.lastSentAt,
    })
    .from(poolMessage)
    .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
    .leftJoin(
      workspaceMember,
      and(
        eq(poolMessage.fromArtist, false),
        eq(workspaceMember.workspaceId, poolChat.workspaceId),
        eq(workspaceMember.role, "owner"),
      ),
    )
    .innerJoin(
      user,
      sql`${user.id} = case when ${poolMessage.fromArtist} then ${poolChat.listenerUserId} else ${workspaceMember.userId} end`,
    )
    .leftJoin(poolInboxEmail, eq(poolInboxEmail.userId, user.id))
    .where(
      and(
        // Most chats are read to the end by both: their messages need no look.
        or(
          isNull(artistReadAt),
          isNull(listenerReadAt),
          gt(lastMessageAt, artistReadAt),
          gt(lastMessageAt, listenerReadAt),
        ),
        or(sql`${readAt} is null`, sql`${poolMessage.createdAt} > ${readAt}`),
        isNull(poolInboxEmail.turnedOffAt),
        notADayAgo,
        isNull(user.suspendedAt),
        sql`not exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})`,
      ),
    );
}

/** The database's time, which messages have too. Null when the account was deleted meanwhile. */
async function timeFor(userId: string): Promise<Date | null> {
  const [row] = await db()
    .select({ now: sql<Date>`now()`.mapWith(poolMessage.createdAt) })
    .from(user)
    .where(eq(user.id, userId));
  return row?.now ?? null;
}

/**
 * Takes the day's email for this person. Null when another run did, or they
 * turned it off. `countedFrom` is from just before the count: a message saved
 * after it is a reason for the next email.
 */
async function claimEmail(userId: string, countedFrom: Date): Promise<string | null> {
  const [claimed] = await db()
    .insert(poolInboxEmail)
    .values({ userId, lastSentAt: countedFrom })
    .onConflictDoUpdate({
      target: poolInboxEmail.userId,
      set: { lastSentAt: countedFrom },
      setWhere: and(isNull(poolInboxEmail.turnedOffAt), notADayAgo),
    })
    .returning({ offKey: poolInboxEmail.offKey });
  return claimed?.offKey ?? null;
}

/**
 * The daily email about messages that wait. It is claimed before it goes out,
 * so that nobody gets two in a day. One that certainly did not arrive is tried
 * again in the next run.
 */
export async function sendInboxEmails(
  now = new Date(),
  deps: { send?: typeof sendSystemEmail } = {},
): Promise<number> {
  if ((poolIsOff() && privatePoolsAreOff()) || !systemMailEnabled()) return 0;
  const send = deps.send ?? sendSystemEmail;
  let sent = 0;
  for (const person of await peopleToEmail()) {
    const { userId, name, emailedAt } = person;
    if (!(await chatsAreThereFor(person))) continue;
    const membership = await getActiveMembership(userId);
    const who: ChatReader = { userId, workspaceId: membership?.workspaceId ?? null };
    const countedFrom = await timeFor(userId);
    if (countedFrom === null) continue;
    const messages = messagesToEmail({ waiting: await unreadMessages(who), emailedAt, now });
    if (messages === 0) continue;
    const notifications = (await poolIsThereFor(person)) ? await unreadNews(userId) : 0;
    const offKey = await claimEmail(userId, countedFrom);
    if (offKey === null) continue;
    const email = composeInboxEmail({
      name,
      messages,
      notifications,
      offKey,
      appUrl: env().APP_URL,
    });
    const outcome = await send({ address: person.email, name }, email, "poolInbox");
    if (outcome.kind === "sent") sent += 1;
    if (outcome.kind === "disabled" || (outcome.kind === "not_sent" && outcome.retryable)) {
      await db()
        .update(poolInboxEmail)
        .set({ lastSentAt: emailedAt })
        .where(eq(poolInboxEmail.userId, userId));
    }
  }
  return sent;
}

export async function inboxEmailIsOn(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ turnedOffAt: poolInboxEmail.turnedOffAt })
    .from(poolInboxEmail)
    .where(eq(poolInboxEmail.userId, userId));
  return row === undefined || row.turnedOffAt === null;
}

/** The switch in the inbox. */
export async function setInboxEmail(userId: string, on: boolean): Promise<void> {
  const turnedOffAt = on ? null : sql`now()`;
  await db()
    .insert(poolInboxEmail)
    .values({ userId, turnedOffAt })
    .onConflictDoUpdate({ target: poolInboxEmail.userId, set: { turnedOffAt } });
}

/** The link in the email. Says nothing about a key that nobody has. */
export async function turnOffInboxEmail(offKey: string): Promise<void> {
  await db()
    .update(poolInboxEmail)
    .set({ turnedOffAt: sql`now()` })
    .where(and(eq(poolInboxEmail.offKey, offKey), isNull(poolInboxEmail.turnedOffAt)));
}
