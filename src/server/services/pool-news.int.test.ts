import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  poolBlock,
  poolChart,
  poolChat,
  poolEntry,
  poolInboxEmail,
  poolListen,
  poolMessage,
  poolNotification,
  track as trackTable,
  user,
  workspace,
} from "@/server/db/schema";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import * as listeners from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import * as chart from "./pool-chart";
import { blockChat, markChatRead, readChat, sendMessage, type ChatReader } from "./pool-chats";
import * as chats from "./pool-chats";
import {
  countNew,
  deleteOldNews,
  inboxEmailIsOn,
  listNews,
  makePoolNews,
  markNewsRead,
  sendInboxEmails,
  setInboxEmail,
  turnOffInboxEmail,
} from "./pool-news";
import { reactInPool } from "./pool-results";
import type { sendSystemEmail, SystemEmailOutcome } from "./system-mail";
import * as systemMail from "./system-mail";

// The chart works as before, for the day it comes back (pool-no-chart.int.test.ts).
vi.mock("@/server/domain/pool-chart", async (load) => ({
  ...(await load<object>()),
  CHART_IS_SHOWN: true,
}));

let off = false;
let there = true;
beforeEach(async () => {
  off = false;
  there = true;
  vi.spyOn(listeners, "poolIsOff").mockImplementation(() => off);
  vi.spyOn(listeners, "poolIsThereFor").mockImplementation(async () => there && !off);
  vi.spyOn(systemMail, "systemMailEnabled").mockReturnValue(true);
  await db().delete(poolEntry);
  await db().delete(poolChat);
  await db().delete(poolInboxEmail);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(title = "Night Drive") {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, title);
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}
type Entry = Awaited<ReturnType<typeof inThePool>>;
const endsIn = ({ entryId }: Entry, interval: string) =>
  db()
    .update(poolEntry)
    .set({
      startsAt: sql`now() - interval '14 days'`,
      endsAt: sql`now() + ${interval}::interval`,
    })
    .where(eq(poolEntry.id, entryId));
const played = ({ entryId, workspaceId }: Entry, userIds: string[]) =>
  db()
    .insert(poolListen)
    .values(
      userIds.map((userId) => ({ entryId, workspaceId, userId, day: "2026-12-30", played: true })),
    );
const newsOf = async (userId: string) =>
  (await listNews(userId, 1)).news.map(({ kind, number }) => (number ? `${kind} ${number}` : kind));

describe("news for the artist", () => {
  it("counts listeners in steps, tells each one once, and not to others", async () => {
    const track = await inThePool();
    const other = await inThePool("Slow Tide");
    const people = await Promise.all(Array.from({ length: 10 }, createListener));
    await played(track, people.slice(0, 9));
    expect(await makePoolNews()).toBe(0);
    await played(track, people.slice(9));
    expect(await makePoolNews()).toBe(1);
    expect(await makePoolNews()).toBe(0);
    expect((await listNews(track.userId, 1)).news).toEqual([
      {
        id: expect.any(String),
        kind: "listeners",
        title: "Night Drive",
        number: 10,
        trackId: track.trackId,
        entryId: null,
        artist: null,
        links: [],
        at: expect.any(Date),
        isNew: true,
        secondChance: false,
      },
    ]);
    expect(await newsOf(other.userId)).toEqual([]);
    // A step stays told when somebody leaves, and is not told again.
    await leavePool({ userId: people[0]!, signedInAt: new Date() });
    expect(await makePoolNews()).toBe(0);
  });

  it("counts for a step only people who are listeners now", async () => {
    const track = await inThePool();
    // One person who clears their listening and plays again adds one here each day.
    await db().update(poolEntry).set({ goneListeners: 9 }).where(eq(poolEntry.id, track.entryId));
    await played(track, [await createListener()]);
    expect(await makePoolNews()).toBe(0);
  });

  it("does not stop for a track or an account that is deleted meanwhile", async () => {
    const [stays, noTrack, noWorkspace, noAccount, deletedNow] = await Promise.all(
      Array.from({ length: 5 }, () => inThePool()),
    );
    for (const track of [stays, noTrack, noWorkspace, noAccount, deletedNow]) {
      await endsIn(track!, "-1 hour");
    }
    // Between reading the stays and saving what is due.
    vi.spyOn(chart, "topTenEntries").mockImplementation(async () => {
      await db().delete(trackTable).where(eq(trackTable.id, noTrack!.trackId));
      await db().delete(workspace).where(eq(workspace.id, noWorkspace!.workspaceId));
      await db().delete(user).where(eq(user.id, noAccount!.userId));
      return new Set();
    });
    await db().transaction(async (tx) => {
      // This one is not finished: the job does not wait for it.
      await tx.delete(trackTable).where(eq(trackTable.id, deletedNow!.trackId));
      expect(await makePoolNews()).toBe(1);
    });
    expect(await newsOf(stays!.userId)).toEqual(["time_over"]);
    expect(await newsOf(deletedNow!.userId)).toEqual([]);
  });

  it("tells about the Top 10 and the end once each", async () => {
    const track = await inThePool();
    const { entryId, workspaceId, userId } = track;
    await db()
      .insert(poolChart)
      .values({ entryId, workspaceId, points: 7, workedOutAt: new Date() });
    await makePoolNews();
    await makePoolNews();
    expect(await newsOf(userId)).toEqual(["top_ten"]);
    await endsIn(track, "-1 hour");
    await makePoolNews();
    await makePoolNews();
    expect(await newsOf(userId)).toEqual(["time_over", "top_ten"]);
  });

  it("says nothing about a track that was taken out, or that ended long ago", async () => {
    const [byArtist, byAdmin, old] = [await inThePool(), await inThePool(), await inThePool()];
    await takeOutOfPool(byArtist.workspaceId, byArtist.trackId);
    await endsIn(byAdmin, "-1 hour");
    await db()
      .update(poolEntry)
      .set({ removedAt: new Date(), removedReason: "Because." })
      .where(eq(poolEntry.id, byAdmin.entryId));
    await endsIn(old, "-49 hours");
    expect(await makePoolNews()).toBe(0);
  });

  it("says nothing to somebody who is shut out, and while the pool is off", async () => {
    const [blocked, one] = [await inThePool(), await inThePool()];
    for (const track of [blocked, one]) await endsIn(track, "-1 hour");
    await db().insert(poolBlock).values({ userId: blocked.userId, reason: "Adverts." });
    off = true;
    expect(await makePoolNews()).toBeNull();
    off = false;
    expect(await makePoolNews()).toBe(1);
    expect(await newsOf(blocked.userId)).toEqual([]);
  });
});

describe("the end of a stay that few people heard", () => {
  const offers = async (userId: string) =>
    (await listNews(userId, 1)).news.map(({ kind, secondChance }) => [kind, secondChance]);

  it("offers to put the track in again, until that is done", async () => {
    const track = await inThePool();
    const { userId, workspaceId, trackId } = track;
    await endsIn(track, "-1 hour");
    await makePoolNews();
    expect(await offers(userId)).toEqual([["time_over", true]]);
    await putInPool({ workspaceId, userId, trackId, genres: ["house"], days: 7 });
    expect(await offers(userId)).toEqual([["time_over", false]]);
    // The end of the second chance is news too, and offers nothing.
    const [second] = await db()
      .select({ entryId: poolEntry.id })
      .from(poolEntry)
      .where(and(eq(poolEntry.trackId, trackId), poolEntry.secondChance));
    await endsIn({ ...track, ...second! }, "-30 minutes");
    await makePoolNews();
    expect(await offers(userId)).toEqual([
      ["time_over", false],
      ["time_over", false],
    ]);
  });

  it("offers nothing when enough people heard it, or the track cannot go in", async () => {
    const [heard, archived, rested] = [await inThePool(), await inThePool(), await inThePool()];
    await played(heard, await Promise.all(Array.from({ length: 5 }, createListener)));
    for (const track of [heard, archived, rested]) await endsIn(track, "-1 hour");
    await makePoolNews();
    await db()
      .update(trackTable)
      .set({ archivedAt: new Date() })
      .where(eq(trackTable.id, archived.trackId));
    await db()
      .update(poolEntry)
      .set({ startsAt: sql`now() - interval '60 days'`, endsAt: sql`now() - interval '31 days'` })
      .where(eq(poolEntry.id, rested.entryId));
    for (const { userId } of [heard, archived, rested]) {
      expect(await offers(userId)).toEqual([["time_over", false]]);
    }
  });
});

describe("a liked track that leaves", () => {
  it("is news within its last day, once, for those who pressed before", async () => {
    const track = await inThePool();
    const [likes, plays, late, quiet, shutOut] = await Promise.all(
      Array.from({ length: 5 }, createListener),
    );
    const { entryId } = track;
    await reactInPool({ userId: likes!, entryId, reaction: "like", on: true });
    await reactInPool({ userId: plays!, entryId, reaction: "wouldPlay", on: true });
    await reactInPool({ userId: shutOut!, entryId, reaction: "like", on: true });
    await db().insert(poolBlock).values({ userId: shutOut!, reason: "Adverts." });
    await endsIn(track, "25 hours");
    await makePoolNews();
    expect(await newsOf(likes!)).toEqual([]);
    await endsIn(track, "23 hours");
    const twoHoursAgo = sql`now() - interval '2 hours'`;
    await db().execute(sql`update pool_reaction set
      liked_at = case when liked_at is not null then ${twoHoursAgo} end,
      would_play_at = case when would_play_at is not null then ${twoHoursAgo} end`);
    await reactInPool({ userId: late!, entryId, reaction: "like", on: true });
    await makePoolNews();
    await makePoolNews();
    expect(await newsOf(likes!)).toEqual(["liked_ends"]);
    expect(await newsOf(plays!)).toEqual(["liked_ends"]);
    for (const userId of [late, quiet, shutOut]) expect(await newsOf(userId!)).toEqual([]);
    expect((await listNews(likes!, 1)).news).toMatchObject([
      { title: "Night Drive", trackId: null, entryId },
    ]);
    // Once it has left, nothing leads there, and its new title stays with the artist.
    await takeOutOfPool(track.workspaceId, track.trackId);
    await db().execute(sql`update track set title = 'Secret' where id = ${track.trackId}`);
    expect((await listNews(likes!, 1)).news).toMatchObject([
      { title: "Night Drive", entryId: null },
    ]);
    // Leaving the pool takes it along, also from an account that stays.
    expect((await listenerData(likes!))?.notifications).toMatchObject([
      { kind: "liked_ends", track: "Night Drive", readAt: null },
    ]);
  });

  it("goes with the listener side of an artist, whose own news stays", async () => {
    const track = await inThePool();
    const { userId, entryId, workspaceId } = track;
    await saveListenerProfile(userId, { publicName: "Nova", role: "dj", genres: ["techno"] });
    await db()
      .insert(poolNotification)
      .values([
        { userId, entryId, workspaceId, kind: "liked_ends" },
        { userId, entryId, workspaceId, kind: "time_over" },
      ]);
    await leavePool({ userId, signedInAt: new Date() });
    expect(await newsOf(userId)).toEqual(["time_over"]);
  });
});

describe("what is new", () => {
  it("counts until it is read, and only for its person", async () => {
    const track = await inThePool();
    const { userId, entryId, workspaceId } = track;
    const stranger = await createArtist();
    const add = (kind: "top_ten" | "time_over") =>
      db().insert(poolNotification).values({ userId, entryId, workspaceId, kind });
    await add("top_ten");
    const who = { userId, workspaceId };
    expect(await countNew(who)).toMatchObject({ messages: 0, notifications: 1 });
    expect(await countNew(stranger)).toMatchObject({ messages: 0, notifications: 0, tracks: 0 });
    const [seen] = (await listNews(userId, 1)).news;
    await add("time_over");
    await markNewsRead(stranger.userId, seen!.id);
    await markNewsRead(userId, randomUUID());
    expect(await countNew(who)).toMatchObject({ messages: 0, notifications: 2 });
    // One that came in after the page was made stays new.
    await markNewsRead(userId, seen!.id);
    expect((await listNews(userId, 1)).news.map(({ kind, isNew }) => ({ kind, isNew }))).toEqual([
      { kind: "time_over", isNew: true },
      { kind: "top_ten", isNew: false },
    ]);
  });

  it("goes after 60 days", async () => {
    const { userId, entryId, workspaceId } = await inThePool();
    const days = (count: number) => sql`now() - make_interval(days => ${count})`;
    await db()
      .insert(poolNotification)
      .values([
        { userId, entryId, workspaceId, kind: "top_ten", createdAt: days(59) },
        { userId, entryId, workspaceId, kind: "time_over", createdAt: days(61) },
      ]);
    await deleteOldNews();
    expect(await newsOf(userId)).toEqual(["top_ten"]);
  });
});

describe("the daily email", () => {
  const arrived: SystemEmailOutcome = { kind: "sent" };
  const mailer = (outcome: SystemEmailOutcome = arrived) => {
    const send = vi.fn<typeof sendSystemEmail>(async () => outcome);
    const to = () => send.mock.calls.map(([person]) => person.address);
    return { send, to, run: () => sendInboxEmails(new Date(), { send }) };
  };
  const addressOf = async (userId: string) =>
    (await db().select({ email: user.email }).from(user).where(eq(user.id, userId)))[0]!.email;
  const hoursPass = async (hours: number) => {
    const back = sql`make_interval(hours => ${hours})`;
    await db()
      .update(poolMessage)
      .set({ createdAt: sql`${poolMessage.createdAt} - ${back}` });
    await db()
      .update(poolChat)
      .set({
        artistReadAt: sql`${poolChat.artistReadAt} - ${back}`,
        listenerReadAt: sql`${poolChat.listenerReadAt} - ${back}`,
      });
    await db()
      .update(poolInboxEmail)
      .set({ lastSentAt: sql`${poolInboxEmail.lastSentAt} - ${back}` });
  };
  async function talk() {
    const track = await inThePool();
    const artist: ChatReader = { userId: track.userId, workspaceId: track.workspaceId };
    const mara: ChatReader = { userId: await createListener(), workspaceId: null };
    const sent = await sendMessage(mara, { entryId: track.entryId, text: "Great drop." });
    const chatId = sent.ok ? sent.chatId : "";
    const say = (who: ChatReader, text = "Hello") => sendMessage(who, { chatId, text });
    return { ...track, artist, mara, chatId, say };
  }

  it("goes once a day at most, only while a message waits, with numbers and no words", async () => {
    const { artist, mara, say } = await talk();
    const { send, to, run } = mailer();
    await run();
    expect(to()).toEqual([]);
    await hoursPass(2);
    // Several runs at once send one.
    await Promise.all([run(), run(), run()]);
    expect(to()).toEqual([await addressOf(artist.userId)]);
    const [, email, kind] = send.mock.calls[0]!;
    expect(kind).toBe("poolInbox");
    expect(email.subject).toContain("1 new message");
    expect(email.body).not.toMatch(/Great drop|Mara|Night Drive/);

    await say(mara);
    await hoursPass(20);
    await run();
    expect(to()).toHaveLength(1);
    await hoursPass(5);
    await run();
    expect(send.mock.calls[1]![1].subject).toContain("2 new messages");
    // Nothing new since the last one.
    await hoursPass(48);
    await run();
    expect(to()).toHaveLength(2);
    await say(artist);
    await hoursPass(25);
    await run();
    expect(to()).toEqual([
      await addressOf(artist.userId),
      await addressOf(artist.userId),
      await addressOf(mara.userId),
    ]);
  });

  it("comes again for a message that was saved while the last one was made", async () => {
    const { artist, mara, say } = await talk();
    await hoursPass(2);
    const count = chats.unreadMessages;
    const counting = vi.spyOn(chats, "unreadMessages").mockImplementation(async (who) => {
      const waiting = await count(who);
      await say(mara, "One more thing.");
      return waiting;
    });
    const { send, to, run } = mailer();
    await run();
    counting.mockRestore();
    expect(to()).toEqual([await addressOf(artist.userId)]);
    expect(send.mock.calls[0]![1].subject).toContain("1 new message");
    await hoursPass(25);
    await run();
    expect(send.mock.calls[1]?.[1].subject).toContain("2 new messages");
  });

  it("does not stop for an account that is deleted while others get theirs", async () => {
    const all = [await talk(), await talk(), await talk()];
    await hoursPass(2);
    const { send, to, run } = mailer();
    let deleted = false;
    send.mockImplementation(async ({ address }) => {
      const others = await Promise.all(all.map(({ userId }) => addressOf(userId).catch(() => "")));
      const next = all[others.findIndex((other) => other !== address)]!;
      if (!deleted) await db().delete(user).where(eq(user.id, next.userId));
      deleted = true;
      return arrived;
    });
    expect(await run()).toBe(2);
    expect(to()).toHaveLength(2);
  });

  it("asks only for people in chats with a message after the last one they read", async () => {
    const { artist, mara, chatId } = await talk();
    await hoursPass(2);
    const { messages } = (await readChat(artist, chatId))!;
    await markChatRead(artist, { chatId, messageId: messages[0]!.id });
    // Both read all of it: the chat's own times say so, whatever its messages say.
    await db()
      .update(poolChat)
      .set({ lastMessageAt: sql`${poolChat.artistReadAt}` })
      .where(and(eq(poolChat.id, chatId), eq(poolChat.listenerUserId, mara.userId)));
    await db().execute(sql`update pool_message set created_at = created_at + interval '1 second'`);
    const counting = vi.spyOn(chats, "unreadMessages");
    const { run } = mailer();
    await run();
    expect(counting).not.toHaveBeenCalled();
  });

  it("does not go for a message that was read, or in a chat that is blocked", async () => {
    const [read, blocked] = [await talk(), await talk()];
    const { chatId, artist } = read;
    const { messages } = (await readChat(artist, chatId))!;
    await markChatRead(artist, { chatId, messageId: messages[0]!.id });
    await blockChat(blocked.mara, { chatId: blocked.chatId, on: true });
    await hoursPass(2);
    const { to, run } = mailer();
    await run();
    expect(to()).toEqual([]);
  });

  it("does not go to somebody who is shut out or for whom the pool is not there", async () => {
    const [blocked, suspended, one] = [await talk(), await talk(), await talk()];
    await db().insert(poolBlock).values({ userId: blocked.userId, reason: "Adverts." });
    await db()
      .update(user)
      .set({ suspendedAt: new Date() })
      .where(eq(user.id, suspended.artist.userId));
    await hoursPass(2);
    const { to, run } = mailer();
    there = false;
    await run();
    there = true;
    off = true;
    await run();
    off = false;
    expect(to()).toEqual([]);
    await run();
    expect(to()).toEqual([await addressOf(one.userId)]);
  });

  it("is tried again when it certainly did not arrive, and else not", async () => {
    await talk();
    await hoursPass(2);
    const failed = mailer({ kind: "not_sent", code: "unreachable", retryable: true });
    await failed.run();
    await failed.run();
    expect(failed.to()).toHaveLength(2);
    const unsure = mailer({ kind: "unknown", code: "unreachable" });
    await unsure.run();
    await unsure.run();
    expect(unsure.to()).toHaveLength(1);
  });

  it("stops with the switch or the link, and only for that person", async () => {
    const [one, other] = [await talk(), await talk()];
    expect(await inboxEmailIsOn(one.userId)).toBe(true);
    await setInboxEmail(one.userId, false);
    expect(await inboxEmailIsOn(one.userId)).toBe(false);
    await hoursPass(2);
    const { send, to, run } = mailer();
    await run();
    expect(to()).toEqual([await addressOf(other.userId)]);
    const offKey = /\/pool-email\/([0-9a-f-]{36})$/m.exec(send.mock.calls[0]![1].body)![1]!;
    await turnOffInboxEmail(randomUUID());
    expect(await inboxEmailIsOn(other.userId)).toBe(true);
    await turnOffInboxEmail(offKey);
    expect(await inboxEmailIsOn(other.userId)).toBe(false);
    await other.say(other.mara);
    await hoursPass(30);
    await run();
    expect(to()).toHaveLength(1);
    await setInboxEmail(other.userId, true);
    await setInboxEmail(one.userId, true);
    await run();
    expect(to().slice(1).sort()).toEqual(
      (await Promise.all([one, other].map(({ userId }) => addressOf(userId)))).sort(),
    );
    const rows = await db()
      .select()
      .from(poolInboxEmail)
      .where(inArray(poolInboxEmail.userId, [one.userId, other.userId]));
    // The link in an old email keeps working.
    expect(rows.map((row) => row.offKey)).toContain(offKey);
  });
});
