import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUploaded } from "@tests/integration/pool";
import {
  createMusician,
  createPrivatePool,
  GETS_NOTHING,
  joinPool,
  type PrivatePoolMade,
} from "@tests/integration/private-pools";
import { db } from "@/server/db/client";
import {
  poolChat,
  poolEntry,
  poolInboxEmail,
  poolMessage,
  privatePoolTrack,
  track,
} from "@/server/db/schema";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import { listenerData } from "./listeners";
import {
  askForDownload,
  chatFromPrivateTrack,
  chatFromTrack,
  readChat,
  sendMessage,
  unreadMessages,
  type ChatReader,
} from "./pool-chats";
import { sendInboxEmails } from "./pool-news";
import { privatePoolTracks, takeTrackOut } from "./private-pool-tracks";
import { leavePrivatePool } from "./private-pools";
import type { sendSystemEmail } from "./system-mail";
import * as systemMail from "./system-mail";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode, track: "off" }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode, POOL_MODE: setting.track }) };
});
beforeEach(() => {
  // Everything here works without the pool for everybody.
  setting.mode = "open";
  setting.track = "off";
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const GONE = { ok: false, code: "gone" };
const listens = (userId: string): ChatReader => ({ userId, workspaceId: null });
const write = (userId: string, placeId: string, text = "Great drop.") =>
  sendMessage(listens(userId), { placeId, text });
const callIt = (trackId: string, artistDisplay: string) =>
  db().update(track).set({ artistDisplay }).where(eq(track.id, trackId));
const chatsOf = (made: PrivatePoolMade) =>
  db().select().from(poolChat).where(eq(poolChat.workspaceId, made.friend.workspaceId));

/** The listener wrote to the friend from their track in the pool. */
async function talk() {
  const made = await createPrivatePool();
  const sent = await write(made.listenerId, made.id);
  if (!sent.ok) throw new Error(sent.code);
  const { chatId } = sent;
  const titles = async (who: ChatReader) =>
    (await readChat(who, chatId))?.messages.map((message) => message.track);
  return { ...made, chatId, mara: listens(made.listenerId), titles };
}

async function putIn(
  { pool, friend }: Pick<PrivatePoolMade, "pool" | "friend">,
  artist: { workspaceId: string; userId: string } = friend,
) {
  const trackId = await createUploaded(artist.workspaceId, "Slow Tide");
  const [place] = await db()
    .insert(privatePoolTrack)
    .values({
      workspaceId: artist.workspaceId,
      trackId,
      poolId: pool.id,
      addedBy: artist.userId,
      statementVersion: 2,
    })
    .returning({ id: privatePoolTrack.id });
  return place!.id;
}

describe("nobody gets to an artist from a private track when", () => {
  for (const [why, prepare] of Object.entries(GETS_NOTHING)) {
    it(why, async () => {
      const made = await createPrivatePool();
      expect(await chatFromPrivateTrack(made.listenerId, made.id)).toMatchObject({
        id: null,
        problem: null,
      });
      const userId = await prepare(made, setting);
      expect(await chatFromPrivateTrack(userId, made.id)).toBeNull();
      expect(await write(userId, made.id)).toEqual(GONE);
      // The same as for a place that never was.
      expect(await chatFromPrivateTrack(userId, randomUUID())).toBeNull();
      expect(await write(userId, randomUUID())).toEqual(GONE);
      expect(await chatsOf(made)).toEqual([]);
    });
  }
});

describe("a chat from a private track", () => {
  it("starts without the track pool, and both sides read which track it is about", async () => {
    const { friend, chatId, mara, id, titles } = await talk();
    expect(await readChat(mara, chatId)).toMatchObject({
      side: "listener",
      name: "Nova Lights",
      problem: null,
      messages: [{ text: "Great drop.", track: "Not out yet" }],
    });
    expect(await unreadMessages(friend)).toHaveLength(1);
    expect(await sendMessage(friend, { chatId, text: "Thank you!" })).toEqual({ ok: true, chatId });
    expect(await titles(friend)).toEqual(["Not out yet", null]);
    // The next one from the same artist's tracks is in the same chat.
    expect(await chatFromPrivateTrack(mara.userId, id)).toMatchObject({ id: chatId });
    expect(await write(mara.userId, id, "And the break!")).toEqual({ ok: true, chatId });
    expect(await titles(mara)).toEqual(["Not out yet", null, "Not out yet"]);
  });

  it("is not for an artist's own track", async () => {
    const made = await createPrivatePool();
    expect(await chatFromPrivateTrack(made.friend.userId, made.id)).toBeNull();
    expect(await write(made.friend.userId, made.id)).toEqual(GONE);
    const { tracks } = await privatePoolTracks(made.friend.userId, made.pool.id);
    expect(tracks).toMatchObject([{ isYours: true, takesMessages: false }]);
  });

  it("does not start from a track under another name, which would lead to the artist", async () => {
    const made = await createPrivatePool();
    const canWrite = async () =>
      (await privatePoolTracks(made.listenerId, made.pool.id)).tracks.map(
        ({ takesMessages }) => takesMessages,
      );
    expect(await canWrite()).toEqual([true]);
    await callIt(made.trackId, "Kyo");
    expect(await canWrite()).toEqual([false]);
    expect(await chatFromPrivateTrack(made.listenerId, made.id)).toBeNull();
    expect(await write(made.listenerId, made.id)).toEqual(GONE);
    await callIt(made.trackId, "Kyo & Nova Lights");
    expect(await canWrite()).toEqual([true]);
    expect(await write(made.listenerId, made.id)).toMatchObject({ ok: true });
  });

  it("does not name a track under another name in a chat that is there", async () => {
    const { friend, trackId, chatId, mara, id, titles } = await talk();
    await callIt(trackId, "Kyo");
    const sent = await sendMessage(mara, { chatId, placeId: id, text: "And this?" });
    expect(sent).toEqual({ ok: true, chatId });
    expect((await titles(friend))!.at(-1)).toBeNull();
  });

  it("names a track no more once it goes by another name, with the title it has then", async () => {
    const { friend, trackId, mara, titles } = await talk();
    await db()
      .update(track)
      .set({ artistDisplay: "Kyo", title: "Kyo's Theme" })
      .where(eq(track.id, trackId));
    expect(await titles(mara)).toEqual([null]);
    expect((await listenerData(mara.userId))?.chats[0]?.messages[0]?.track).toBeNull();
    // Both names are the artist's own.
    expect(await titles(friend)).toEqual(["Kyo's Theme"]);
    await callIt(trackId, "Nova Lights & Juno");
    expect(await titles(mara)).toEqual(["Kyo's Theme"]);
  });

  it("does not name a track of somebody else", async () => {
    const made = await talk();
    const jo = await createMusician("Jo");
    await joinPool(made.pool, jo.userId);
    const placeId = await putIn(made, jo);
    await sendMessage(made.mara, { chatId: made.chatId, placeId, text: "Hm." });
    expect(await made.titles(made.friend)).toEqual(["Not out yet", null]);
  });

  it("keeps the title from a listener who cannot hear the track any more", async () => {
    const made = await talk();
    const { maker, friend, pool, id, mara, titles } = made;
    const inFiles = async () => {
      const theirs = await listenerData(mara.userId);
      const artists = await listenerData(friend.userId, friend.workspaceId);
      return [theirs?.chats[0], artists?.chatsWithListeners[0]].map(
        (chat) => chat?.messages[0]?.track,
      );
    };
    expect(await inFiles()).toEqual(["Not out yet", "Not out yet"]);
    await takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id });
    await db().update(track).set({ title: "Secret" }).where(eq(track.id, made.trackId));
    expect(await titles(mara)).toEqual([null]);
    expect(await titles(friend)).toEqual(["Secret"]);
    expect(await inFiles()).toEqual([null, "Secret"]);
  });

  it("goes on when they left the pool, and is there to read when private pools are gone", async () => {
    const { pool, friend, chatId, mara } = await talk();
    const say = (who: ChatReader) => sendMessage(who, { chatId, text: "Still there?" });
    await leavePrivatePool({ userId: mara.userId, poolId: pool.id });
    expect(await say(mara)).toEqual({ ok: true, chatId });
    setting.mode = "off";
    for (const who of [mara, friend]) {
      expect(await say(who)).toEqual({ ok: false, code: "closed" });
      expect(await readChat(who, chatId)).toMatchObject({
        problem: "closed",
        messages: [{ text: "Great drop." }, { text: "Still there?", track: null }],
      });
    }
  });

  it("outlives the track, and a message is about one track at most", async () => {
    const { friend, trackId, chatId, titles } = await talk();
    const [entry] = await db()
      .insert(poolEntry)
      .values({
        workspaceId: friend.workspaceId,
        trackId,
        title: "Not out yet",
        genres: ["techno"],
        endsAt: sql`now() + interval '1 day'`,
      })
      .returning({ id: poolEntry.id });
    await expect(
      db().update(poolMessage).set({ entryId: entry!.id }).where(eq(poolMessage.chatId, chatId)),
    ).rejects.toMatchObject({ cause: { constraint: "pool_message_about_check" } });
    await db().delete(track).where(eq(track.id, trackId));
    expect(await titles(friend)).toEqual([null]);
  });
});

it("is no way to the tracks of the track pool", async () => {
  const made = await createPrivatePool();
  const [entry] = await db()
    .insert(poolEntry)
    .values({
      workspaceId: made.friend.workspaceId,
      trackId: made.trackId,
      title: "Not out yet",
      genres: ["techno"],
      endsAt: sql`now() + interval '1 day'`,
    })
    .returning({ id: poolEntry.id });
  const from = { entryId: entry!.id };
  expect(await chatFromTrack(made.listenerId, from.entryId)).toMatchObject({ problem: "closed" });
  expect(await sendMessage(listens(made.listenerId), { ...from, text: "Hi" })).toEqual({
    ok: false,
    code: "closed",
  });
  // Nor with a chat that began in a private pool: the title would be in the answer.
  const sent = await write(made.listenerId, made.id);
  if (!sent.ok) throw new Error(sent.code);
  const { chatId } = sent;
  const closed = { ok: false, code: "closed" };
  for (const there of [from, { ...from, chatId }]) {
    expect(await sendMessage(listens(made.listenerId), { ...there, text: "Hi" })).toEqual(closed);
  }
  expect(await askForDownload(made.listenerId, { ...from, words: "" })).toEqual(closed);
  setting.track = "open";
  expect(await sendMessage(listens(made.listenerId), { ...from, text: "Hi" })).toEqual({
    ok: true,
    chatId,
  });
});

it("is told by email while only private pools are on, and not while every pool is off", async () => {
  await db().delete(poolChat);
  await db().delete(poolInboxEmail);
  const { chatId } = await talk();
  await db()
    .update(poolMessage)
    .set({ createdAt: sql`now() - interval '1 day'` })
    .where(eq(poolMessage.chatId, chatId));
  vi.spyOn(systemMail, "systemMailEnabled").mockReturnValue(true);
  const send = vi.fn<typeof sendSystemEmail>(async () => ({ kind: "sent" }) as never);
  const run = () => sendInboxEmails(new Date(), { send });
  setting.mode = "off";
  expect(await run()).toBe(0);
  setting.mode = "open";
  expect(await run()).toBe(1);
  const [, email] = send.mock.calls[0]!;
  expect(email.subject).toBe("1 new message in your LinkTrack inbox");
  expect(JSON.stringify(email)).not.toMatch(/Not out yet|Great drop|Night Crew/);
  expect(await run()).toBe(0);
});
