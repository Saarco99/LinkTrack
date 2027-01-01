import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  contact,
  listenerProfile,
  poolBlock,
  poolChat,
  poolChatBlock,
  poolEntry,
  poolMessage,
  poolNotification,
  poolReport,
  user,
  workspace,
} from "@/server/db/schema";
import { CHATS_A_DAY } from "@/server/domain/pool-chat";
import { eraseContact } from "@/server/repositories/contacts";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import * as listeners from "./listeners";
import { putInPool, setTakesMessages, takeOutOfPool } from "./pool";
import {
  artistsWithAddress,
  blockChat,
  chatFromTrack,
  deleteOldChats,
  listChats,
  markChatRead,
  MESSAGES_SHOWN,
  readChat,
  saveAsContact,
  sendMessage,
  shareEmail,
  unreadMessages,
  workspaceHasChat,
  writersAbout,
  type ChatReader,
} from "./pool-chats";
import { reportMessage } from "./pool-message-reports";

let open = true;
beforeEach(async () => {
  open = true;
  vi.spyOn(listeners, "poolIsThereFor").mockImplementation(async () => open);
  await db().delete(poolEntry);
  await db().delete(poolChat);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(owner?: { workspaceId: string; userId: string }) {
  const artist = owner ?? (await createArtist());
  const trackId = await createUploaded(artist.workspaceId);
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, artist: artist as ChatReader, trackId, entryId: entry!.id };
}
const listener = async (): Promise<ChatReader> => ({
  userId: await createListener(),
  workspaceId: null,
});

/** A chat with one message from the listener. */
async function talk(owner?: { workspaceId: string; userId: string }) {
  const at = await inThePool(owner);
  const mara = await listener();
  const sent = await sendMessage(mara, { entryId: at.entryId, text: "Great drop." });
  if (!sent.ok) throw new Error(sent.code);
  const { chatId } = sent;
  const say = (who: ChatReader, text = "Hello") => sendMessage(who, { chatId, text });
  return { ...at, mara, chatId, say };
}
const texts = async (who: ChatReader, chatId: string) =>
  (await readChat(who, chatId))?.messages.map(({ from, text }) => `${from}: ${text}`);
const shutOut = (userId: string) => db().insert(poolBlock).values({ userId, reason: "Adverts." });

describe("a chat", () => {
  it("starts from a track, and both sides read it", async () => {
    const { artist, mara, entryId, chatId, say } = await talk();
    expect(await say(artist, "Thank you!")).toEqual({ ok: true, chatId });
    expect(await texts(mara, chatId)).toEqual(["listener: Great drop.", "artist: Thank you!"]);
    expect(await readChat(mara, chatId)).toMatchObject({
      id: chatId,
      side: "listener",
      name: "Nova Lights",
      role: null,
      email: null,
      sharesEmail: false,
      problem: null,
      messages: [{ track: "Night Drive" }, { track: null }],
      hasOlder: false,
    });
    expect(await readChat(artist, chatId)).toMatchObject({
      side: "artist",
      name: "Mara",
      role: "dj",
      email: null,
      contactId: null,
    });
    // A second track of the same artist leads to the same chat.
    expect(await chatFromTrack(mara.userId, entryId)).toMatchObject({ id: chatId });
    const next = await inThePool({ workspaceId: artist.workspaceId!, userId: artist.userId });
    expect(await sendMessage(mara, { entryId: next.entryId, text: "And this one!" })).toEqual({
      ok: true,
      chatId,
    });
  });

  it("is nobody else's, and an id of others reads like one that does not exist", async () => {
    const { mara, chatId, trackId } = await talk();
    const message = (await readChat(mara, chatId))!.messages[0]!.id;
    const others = [await listener(), await createArtist(), { ...(await createArtist()) }];
    for (const who of others) {
      for (const id of [chatId, randomUUID()]) {
        expect(await readChat(who, id)).toBeNull();
        expect(await sendMessage(who, { chatId: id, text: "Hi" })).toEqual({
          ok: false,
          code: "gone",
        });
        expect(await blockChat(who, { chatId: id, on: true })).toBe(false);
        expect(await shareEmail({ userId: who.userId, chatId: id, on: true })).toBe(false);
        expect(await saveAsContact(who, id)).toBeNull();
        await markChatRead(who, { chatId: id, messageId: message });
      }
      expect((await listChats(who, 1)).chats).toEqual([]);
      expect(await unreadMessages(who)).toEqual([]);
      if (who.workspaceId) expect(await writersAbout(who.workspaceId, trackId)).toEqual([]);
    }
    expect(await db().select().from(poolChat)).toMatchObject([
      { artistReadAt: null, artistBlockedAt: null, listenerBlockedAt: null, emailSharedAt: null },
    ]);
  });

  it("does not show another chat's messages by the id to read before", async () => {
    const [one, other] = [await talk(), await talk()];
    const foreign = (await readChat(other.mara, other.chatId))!.messages[0]!.id;
    for (const before of [foreign, randomUUID()]) {
      expect(await readChat(one.mara, one.chatId, before)).toMatchObject({ messages: [] });
    }
  });

  it("starts only from a track the listener can hear, and not from their own", async () => {
    const { workspaceId, userId, trackId, entryId, artist } = await inThePool();
    await saveListenerProfile(userId, { publicName: "Nova", role: "dj", genres: ["techno"] });
    const gone = { ok: false, code: "gone" };
    expect(await sendMessage(artist, { entryId, text: "Me." })).toEqual(gone);
    expect(await chatFromTrack(userId, entryId)).toBeNull();
    const mara = await listener();
    expect(await sendMessage(mara, { entryId: randomUUID(), text: "Hi" })).toEqual(gone);
    // Somebody without a listener side.
    const stranger = await createArtist();
    expect(await sendMessage(stranger, { entryId, text: "Hi" })).toEqual(gone);
    expect(await chatFromTrack(stranger.userId, entryId)).toBeNull();
    await takeOutOfPool(workspaceId, trackId);
    expect(await sendMessage(mara, { entryId, text: "Hi" })).toEqual(gone);
    expect(await chatFromTrack(mara.userId, entryId)).toBeNull();
    expect(await db().select().from(poolChat)).toEqual([]);
  });

  it("goes on after the track has left, but no message names it any more", async () => {
    const { workspaceId, trackId, entryId, mara, artist, chatId, say } = await talk();
    await say(artist);
    await takeOutOfPool(workspaceId!, trackId);
    expect(await sendMessage(mara, { chatId, entryId, text: "Still there?" })).toMatchObject({
      ok: true,
    });
    const { messages } = (await readChat(mara, chatId))!;
    expect(messages.map(({ track }) => track)).toEqual(["Night Drive", null, null]);
  });

  it("does not name a track of somebody else", async () => {
    const { mara, chatId } = await talk();
    const other = await inThePool();
    await sendMessage(mara, { chatId, entryId: other.entryId, text: "Hm." });
    expect((await readChat(mara, chatId))!.messages.at(-1)).toMatchObject({ track: null });
  });

  it("shows the newest messages, and the older ones when asked", async () => {
    const { chatId, artist, workspaceId } = await talk();
    await db()
      .insert(poolMessage)
      .values(
        Array.from({ length: MESSAGES_SHOWN }, (_, index) => ({
          chatId,
          workspaceId: workspaceId!,
          fromArtist: index % 2 === 0,
          body: `Number ${index}`,
          createdAt: sql`now() + make_interval(secs => ${index + 1})`,
        })),
      );
    const newest = (await readChat(artist, chatId))!;
    expect(newest).toMatchObject({ hasOlder: true, messages: { length: MESSAGES_SHOWN } });
    expect(newest.messages[0]).toMatchObject({ text: "Number 0" });
    expect(await readChat(artist, chatId, newest.messages[0]!.id)).toMatchObject({
      hasOlder: false,
      messages: [{ text: "Great drop." }],
    });
  });
});

describe("the limits", () => {
  it("stop the fourth message without an answer, also when all come at once", async () => {
    const { mara, artist, chatId, say } = await talk();
    const answers = await Promise.all(Array.from({ length: 5 }, () => say(mara)));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(2);
    expect(answers.filter(({ ok }) => !ok)).toEqual(
      Array.from({ length: 3 }, () => ({ ok: false, code: "wait" })),
    );
    expect(await readChat(mara, chatId)).toMatchObject({ problem: "wait" });
    expect(await readChat(artist, chatId)).toMatchObject({ problem: null });
    await say(artist);
    expect(await readChat(mara, chatId)).toMatchObject({ problem: null });
    expect(await say(mara)).toMatchObject({ ok: true });
  });

  it("count the messages of a first press that is sent several times", async () => {
    const { entryId } = await inThePool();
    const mara = await listener();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => sendMessage(mara, { entryId, text: "Hi" })),
    );
    expect(answers.filter(({ ok }) => ok)).toHaveLength(3);
    expect(await db().select().from(poolChat)).toHaveLength(1);
  });

  it("do not count a message again that is sent again after a lost answer", async () => {
    const { entryId, artist } = await inThePool();
    const mara = await listener();
    const id = randomUUID();
    const send = () => sendMessage(mara, { id, entryId, text: "Hi" });
    // Also when the first press and the second one arrive together.
    const [first, second] = await Promise.all([send(), send()]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
    const chatId = first!.ok ? first!.chatId : "";
    const third = { id: randomUUID(), chatId, text: "Three" };
    await sendMessage(mara, { chatId, text: "Two" });
    expect(await sendMessage(mara, third)).toEqual({ ok: true, chatId });
    // It is there, so this is no fourth message.
    expect(await sendMessage(mara, third)).toEqual({ ok: true, chatId });
    expect(await texts(mara, chatId)).toEqual(["listener: Hi", "listener: Two", "listener: Three"]);
    // The id of what the other side wrote says nothing, and changes nothing.
    await expect(sendMessage(artist, { id, chatId, text: "Mine" })).rejects.toThrow();
    expect(await texts(mara, chatId)).toHaveLength(3);
  });

  it("know a first message that is sent again after the track has left", async () => {
    const { workspaceId, trackId, entryId, artist } = await inThePool();
    const [mara, jo] = [await listener(), await listener()];
    const first = { id: randomUUID(), entryId, text: "Hi" };
    const sent = await sendMessage(mara, first);
    expect(sent).toMatchObject({ ok: true });
    await takeOutOfPool(workspaceId, trackId);
    expect(await sendMessage(mara, first)).toEqual(sent);
    const gone = { ok: false, code: "gone" };
    // Another message, and the same id from somebody who did not write it.
    expect(await sendMessage(mara, { ...first, id: randomUUID() })).toEqual(gone);
    expect(await sendMessage(jo, first)).toEqual(gone);
    const chatId = sent.ok ? sent.chatId : "";
    const answer = randomUUID();
    await sendMessage(artist, { id: answer, chatId, text: "Thank you!" });
    expect(await sendMessage(mara, { ...first, id: answer })).toEqual(gone);
    expect(await texts(mara, chatId)).toEqual(["listener: Hi", "artist: Thank you!"]);
  });

  it("let a listener start so many chats a day", async () => {
    const { workspaceId, entryId, chatId, mara } = await talk();
    const others = await Promise.all(Array.from({ length: CHATS_A_DAY - 2 }, createArtist));
    await db()
      .insert(poolChat)
      .values(others.map((one) => ({ workspaceId: one.workspaceId, listenerUserId: mara.userId })));
    const [one, two] = [await inThePool(), await inThePool()];
    // One is left, and two are started at once.
    const answers = await Promise.all(
      [one, two].map((at) => sendMessage(mara, { entryId: at.entryId, text: "Hi" })),
    );
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers).toContainEqual({ ok: false, code: "too_many_chats" });
    const three = await inThePool();
    expect(await chatFromTrack(mara.userId, three.entryId)).toMatchObject({
      id: null,
      name: "Nova Lights",
      problem: "too_many_chats",
    });
    // The chats they have go on.
    expect(await chatFromTrack(mara.userId, entryId)).toMatchObject({ id: chatId, problem: null });
    expect(await sendMessage(mara, { entryId, text: "Hi" })).toMatchObject({ ok: true });
    await db()
      .update(poolChat)
      .set({ createdAt: sql`now() - interval '25 hours'` })
      .where(eq(poolChat.workspaceId, workspaceId!));
    expect(await chatFromTrack(mara.userId, three.entryId)).toMatchObject({ problem: null });
  });

  it("let an artist turn messages off for a track, and chats that exist go on", async () => {
    const { workspaceId, trackId, entryId, mara, chatId } = await talk();
    await setTakesMessages(workspaceId!, trackId, false);
    const jo = await listener();
    const off = { ok: false, code: "messages_off" };
    expect(await sendMessage(jo, { entryId, text: "Hi" })).toEqual(off);
    expect(await chatFromTrack(jo.userId, entryId)).toMatchObject({ problem: "messages_off" });
    expect(await sendMessage(mara, { entryId, text: "Hi" })).toEqual({ ok: true, chatId });
    expect((await readChat(mara, chatId))!.messages.at(-1)).toMatchObject({ track: null });
    await setTakesMessages((await createArtist()).workspaceId, trackId, true);
    expect(await sendMessage(jo, { entryId, text: "Hi" })).toEqual(off);
    await setTakesMessages(workspaceId!, trackId, true);
    expect(await sendMessage(jo, { entryId, text: "Hi" })).toMatchObject({ ok: true });
  });

  it("stop a program that writes without end", async () => {
    const { mara, chatId } = await talk();
    const answers = [];
    for (let time = 0; time < 40; time += 1) {
      answers.push(await sendMessage(mara, { chatId, text: "Hi" }));
    }
    expect(answers.at(-1)).toEqual({ ok: false, code: "too_fast" });
  });
});

describe("a block", () => {
  it.each(["artist", "listener"] as const)("by the %s ends the talk for both", async (by) => {
    const at = await talk();
    const { chatId, say } = at;
    const [who, other] = by === "artist" ? [at.artist, at.mara] : [at.mara, at.artist];
    await say(at.artist);
    expect(await blockChat(who, { chatId, on: true })).toBe(true);
    expect(await readChat(who, chatId)).toMatchObject({ youBlocked: true, problem: "you_blocked" });
    expect(await readChat(other, chatId)).toMatchObject({ youBlocked: false, problem: "over" });
    expect(await say(who)).toEqual({ ok: false, code: "you_blocked" });
    expect(await say(other)).toEqual({ ok: false, code: "over" });
    // Nothing counts as new, and the other one cannot lift it.
    expect(await unreadMessages(other)).toEqual([]);
    expect(await blockChat(other, { chatId, on: false })).toBe(true);
    expect(await readChat(who, chatId)).toMatchObject({ youBlocked: true });
    await blockChat(who, { chatId, on: false });
    expect(await say(who)).toMatchObject({ ok: true });
  });

  it("by the artist holds when the chat is gone and the listener joins again", async () => {
    const artist = await createArtist();
    const { mara, chatId, entryId } = await talk(artist);
    // An artist who listens has an account that stays when they leave the pool.
    const rosa = { userId: (await createArtist()).userId, workspaceId: null };
    const join = () =>
      saveListenerProfile(rosa.userId, { publicName: "Rosa", role: "dj", genres: ["techno"] });
    const leave = () => leavePool({ userId: rosa.userId, signedInAt: new Date() });
    const write = () => sendMessage(rosa, { entryId, text: "Hi" });
    const blocks = () =>
      db()
        .select({ userId: poolChatBlock.userId })
        .from(poolChatBlock)
        .where(eq(poolChatBlock.workspaceId, artist.workspaceId));
    await join();
    const sent = await write();
    const rosasChat = { chatId: sent.ok ? sent.chatId : "" };
    await blockChat(artist, { ...rosasChat, on: true });
    await blockChat(artist, { ...rosasChat, on: true });
    expect(await blocks()).toEqual([{ userId: rosa.userId }]);
    await leave();
    await join();
    expect(await write()).toEqual({ ok: false, code: "over" });
    expect(await chatFromTrack(rosa.userId, entryId)).toMatchObject({ id: null, problem: "over" });
    // Other artists did not block them, and this artist blocked nobody else.
    const other = await inThePool();
    expect(await sendMessage(rosa, { entryId: other.entryId, text: "Hi" })).toMatchObject({
      ok: true,
    });
    expect(await sendMessage(mara, { chatId, text: "Hi" })).toMatchObject({ ok: true });
    // The artist's data says that there is one, and not who came back.
    const data = await listenerData(artist.userId, artist.workspaceId);
    expect(data?.blockedWithoutChat).toEqual([{ blockedAt: expect.any(Date) }]);
    expect((await listenerData(rosa.userId))?.blockedWithoutChat).toEqual([]);
  });

  it("by the artist holds when the chat was deleted for its age, and not after they lift it", async () => {
    const { mara, artist, chatId, entryId, say } = await talk();
    await blockChat(artist, { chatId, on: true });
    // It is in the chat's own part of the data while there is one.
    expect(await listenerData(artist.userId, artist.workspaceId)).toMatchObject({
      chatsWithListeners: [{ blockedByYouAt: expect.any(Date) }],
      blockedWithoutChat: [],
    });
    await blockChat(artist, { chatId, on: false });
    expect(await say(mara)).toMatchObject({ ok: true });
    await db().delete(poolChat).where(eq(poolChat.id, chatId));
    const again = await sendMessage(mara, { entryId, text: "Hi" });
    expect(again).toMatchObject({ ok: true });

    await blockChat(artist, { chatId: again.ok ? again.chatId : "", on: true });
    await db()
      .update(poolChat)
      .set({ lastMessageAt: sql`now() - interval '13 months'` });
    expect(await deleteOldChats()).toBe(1);
    expect(await sendMessage(mara, { entryId, text: "Hi" })).toEqual({ ok: false, code: "over" });
  });

  it("by the listener is no block by the artist", async () => {
    const { mara, chatId } = await talk();
    await blockChat(mara, { chatId, on: true });
    const blocks = db().select().from(poolChatBlock).where(eq(poolChatBlock.userId, mara.userId));
    expect(await blocks).toEqual([]);
  });

  it("by an admin leaves the chat to read, and nothing to write", async () => {
    const { mara, artist, chatId, say } = await talk();
    await shareEmail({ userId: mara.userId, chatId, on: true });
    await shutOut(mara.userId);
    expect(await texts(mara, chatId)).toEqual(["listener: Great drop."]);
    expect(await say(mara)).toEqual({ ok: false, code: "shut_out" });
    expect(await say(artist)).toEqual({ ok: false, code: "over" });
    // The artist keeps the words, and loses the address.
    expect(await readChat(artist, chatId)).toMatchObject({ email: null, problem: "over" });
    expect(await saveAsContact(artist, chatId)).toBeNull();
  });

  it("is not needed while the pool is closed: nobody writes, and all of it can be read", async () => {
    const { mara, artist, entryId, chatId, say } = await talk();
    const jo = await listener();
    open = false;
    const closed = { ok: false, code: "closed" };
    expect(await say(mara)).toEqual(closed);
    expect(await say(artist)).toEqual(closed);
    expect(await sendMessage(jo, { entryId, text: "Hi" })).toEqual(closed);
    expect(await readChat(mara, chatId)).toMatchObject({
      problem: "closed",
      messages: [{ text: "Great drop." }],
    });
    // They can still protect themselves.
    expect(await blockChat(mara, { chatId, on: true })).toBe(true);
  });

  it("by an admin of the artist hides their name", async () => {
    const { mara, artist, chatId, say } = await talk();
    await shutOut(artist.userId);
    expect(await readChat(mara, chatId)).toMatchObject({ name: null, problem: "over" });
    expect((await listChats(mara, 1)).chats).toMatchObject([{ name: null }]);
    expect(await say(artist)).toEqual({ ok: false, code: "shut_out" });
    expect(await say(mara)).toEqual({ ok: false, code: "over" });
  });
});

describe("the email address", () => {
  it("shows while it is shared, and can become a contact only then", async () => {
    const { mara, artist, chatId, workspaceId } = await talk();
    expect(await saveAsContact(artist, chatId)).toBeNull();
    // Only the listener shares it.
    expect(await shareEmail({ userId: artist.userId, chatId, on: true })).toBe(false);
    expect(await shareEmail({ userId: mara.userId, chatId, on: true })).toBe(true);
    const [account] = await db().select().from(user).where(eq(user.id, mara.userId));
    expect(await readChat(artist, chatId)).toMatchObject({ email: account!.email });
    expect(await readChat(mara, chatId)).toMatchObject({ sharesEmail: true, email: null });
    expect(await artistsWithAddress(mara.userId)).toEqual([{ chatId, name: "Nova Lights" }]);
    const contacts = () => db().select().from(contact).where(eq(contact.workspaceId, workspaceId!));
    expect(await contacts()).toEqual([]);

    const contactId = await saveAsContact(artist, chatId);
    expect(await contacts()).toMatchObject([
      { id: contactId, name: "Mara", role: "dj", email: account!.email },
    ]);
    expect(await readChat(artist, chatId)).toMatchObject({ contactId });
    // A second press leads to the same contact, and the listener cannot make one.
    expect(await saveAsContact(artist, chatId)).toBe(contactId);
    expect(await saveAsContact(mara, chatId)).toBeNull();

    await shareEmail({ userId: mara.userId, chatId, on: false });
    expect(await readChat(artist, chatId)).toMatchObject({ email: null, contactId: null });
    expect(await artistsWithAddress(mara.userId)).toEqual([]);
  });

  it("goes when the listener blocks, and can be taken back by somebody who is shut out", async () => {
    const { mara, artist, chatId } = await talk();
    await shareEmail({ userId: mara.userId, chatId, on: true });
    await blockChat(mara, { chatId, on: true });
    expect(await readChat(artist, chatId)).toMatchObject({ email: null });
    expect(await shareEmail({ userId: mara.userId, chatId, on: true })).toBe(false);
    await blockChat(mara, { chatId, on: false });
    await shareEmail({ userId: mara.userId, chatId, on: true });
    await shutOut(mara.userId);
    expect(await shareEmail({ userId: mara.userId, chatId, on: true })).toBe(false);
    expect(await shareEmail({ userId: mara.userId, chatId, on: false })).toBe(true);
    expect(await artistsWithAddress(mara.userId)).toEqual([]);
  });

  it("was all there is in some old chats, which go when it is taken back", async () => {
    const { workspaceId } = await createArtist();
    const mara = await listener();
    const [chat] = await db()
      .insert(poolChat)
      .values({ workspaceId, listenerUserId: mara.userId, emailSharedAt: new Date() })
      .returning();
    expect((await listChats(mara, 1)).chats).toMatchObject([{ last: null }]);
    await shareEmail({ userId: mara.userId, chatId: chat!.id, on: false });
    expect(await db().select().from(poolChat)).toEqual([]);
  });
});

describe("what is new", () => {
  it("counts what the other side wrote, until it is read", async () => {
    const { mara, artist, chatId, say } = await talk();
    await say(mara, "Second.");
    expect(await unreadMessages(artist)).toHaveLength(2);
    expect(await unreadMessages(mara)).toEqual([]);
    const { messages } = (await readChat(artist, chatId))!;
    // Reading does not count by itself: the page says up to where.
    expect(await unreadMessages(artist)).toHaveLength(2);
    await markChatRead(artist, { chatId, messageId: messages[0]!.id });
    expect(await unreadMessages(artist)).toHaveLength(1);
    expect((await listChats(artist, 1)).chats).toMatchObject([
      { id: chatId, unread: 1, name: "Mara", last: { from: "listener", text: "Second." } },
    ]);
    await markChatRead(artist, { chatId, messageId: messages[1]!.id });
    // An older one, or one of nobody, takes nothing back.
    await markChatRead(artist, { chatId, messageId: messages[0]!.id });
    await markChatRead(artist, { chatId, messageId: randomUUID() });
    expect(await unreadMessages(artist)).toEqual([]);
    // Who answers has read what was there.
    await say(mara, "Third.");
    await say(artist);
    expect(await unreadMessages(artist)).toEqual([]);
    expect(await unreadMessages(mara)).toHaveLength(1);
  });

  it("looks only into chats with a message after the last one that was read", async () => {
    const { artist, chatId } = await talk();
    const { messages } = (await readChat(artist, chatId))!;
    await markChatRead(artist, { chatId, messageId: messages[0]!.id });
    // The time of the chat's last message decides, before any message is read.
    await db().execute(sql`update pool_message set created_at = created_at + interval '1 second'`);
    expect(await unreadMessages(artist)).toEqual([]);
    await db().execute(sql`update pool_chat set last_message_at = now() + interval '1 second'`);
    expect(await unreadMessages(artist)).toHaveLength(1);
  });

  it("has both kinds of chats of somebody who is an artist and a listener", async () => {
    const nova = await talk();
    await saveListenerProfile(nova.artist.userId, {
      publicName: "Nova DJ",
      role: "producer",
      genres: ["techno"],
    });
    const other = await inThePool();
    const sent = await sendMessage(nova.artist, { entryId: other.entryId, text: "Hi" });
    expect(sent).toMatchObject({ ok: true });
    await sendMessage(other.artist, { chatId: sent.ok ? sent.chatId : "", text: "Hello" });
    expect((await listChats(nova.artist, 1)).chats).toMatchObject([
      { side: "listener", name: "Nova Lights", unread: 1 },
      { side: "artist", name: "Mara", unread: 1 },
    ]);
    expect(await unreadMessages(nova.artist)).toHaveLength(2);
  });
});

describe("somebody an admin blocked", () => {
  it("makes nothing new for the other side, and is not named at the track", async () => {
    const { workspaceId, trackId, mara, artist, chatId, say } = await talk();
    await say(artist);
    await say(mara, "Buy my pack.");
    await shutOut(mara.userId);
    expect(await unreadMessages(artist)).toEqual([]);
    expect(await writersAbout(workspaceId!, trackId)).toEqual([]);
    expect((await listChats(artist, 1)).chats).toMatchObject([{ id: chatId, unread: 0 }]);

    const other = await talk();
    await other.say(other.artist);
    await shutOut(other.artist.userId);
    expect(await unreadMessages(other.mara)).toEqual([]);
    // Somebody who is shut out still reads what others write to them.
    const third = await talk();
    await shutOut(third.artist.userId);
    expect(await unreadMessages(third.artist)).toHaveLength(1);
  });
});

describe("the artist's track page", () => {
  it("names who wrote, without the words, and nobody who only listened", async () => {
    const { workspaceId, trackId, chatId, mara, artist, say } = await talk();
    await listener();
    await say(artist);
    await say(mara, "From the inbox.");
    const writers = await writersAbout(workspaceId!, trackId);
    expect(writers).toEqual([{ chatId, name: "Mara", role: "dj", at: expect.any(Date) }]);
    expect(await workspaceHasChat(workspaceId!)).toBe(true);
    expect(await workspaceHasChat((await createArtist()).workspaceId)).toBe(false);
  });
});

describe("the end of a chat", () => {
  it("comes with the listener side, and their data had it", async () => {
    const { mara, artist, chatId, say } = await talk();
    await say(artist, "Thank you!");
    await shareEmail({ userId: mara.userId, chatId, on: true });
    expect((await listenerData(mara.userId))?.chats).toEqual([
      {
        artist: "Nova Lights",
        startedAt: expect.any(Date),
        emailSharedAt: expect.any(Date),
        blockedByYouAt: null,
        messages: [
          {
            from: "you",
            track: "Night Drive",
            text: "Great drop.",
            sentAt: expect.any(Date),
            deletedByUsAt: null,
          },
          expect.objectContaining({ from: "artist", text: "Thank you!" }),
        ],
      },
    ]);
    await leavePool({ userId: mara.userId, signedInAt: new Date() });
    expect(await readChat(artist, chatId)).toBeNull();
    expect(await db().select().from(poolMessage)).toEqual([]);
  });

  it("is in the artist's data too, also without a listener side", async () => {
    const { mara, artist, chatId, say } = await talk();
    await say(artist, "Thank you!");
    await shareEmail({ userId: mara.userId, chatId, on: true });
    const data = await listenerData(artist.userId, artist.workspaceId);
    expect(data).toMatchObject({ account: { name: "Nova Lights" }, listener: null, chats: [] });
    expect(data?.chatsWithListeners).toEqual([
      {
        listener: "Mara",
        role: "dj",
        startedAt: expect.any(Date),
        blockedByYouAt: null,
        messages: [
          {
            from: "listener",
            track: "Night Drive",
            text: "Great drop.",
            sentAt: expect.any(Date),
            deletedByUsAt: null,
          },
          expect.objectContaining({ from: "you", text: "Thank you!" }),
        ],
      },
    ]);
    // Nobody finds a chat of others in their file.
    expect((await listenerData(mara.userId))?.chatsWithListeners).toEqual([]);
    const stranger = await createArtist();
    const theirs = await listenerData(stranger.userId, stranger.workspaceId);
    expect(theirs).toMatchObject({ chats: [], chatsWithListeners: [] });
  });

  it("comes with the artist's workspace, and leaves nothing of it behind", async () => {
    const { workspaceId, userId, entryId, mara, chatId, artist, say } = await talk();
    await say(artist);
    const [message] = (await readChat(artist, chatId))!.messages;
    await reportMessage(artist, { messageId: message!.id, reason: "misleading" });
    await db()
      .insert(poolNotification)
      .values([
        { userId, entryId, workspaceId: workspaceId!, kind: "top_ten" },
        { userId: mara.userId, entryId, workspaceId: workspaceId!, kind: "liked_ends" },
      ]);
    await db().delete(workspace).where(eq(workspace.id, workspaceId!));
    expect(await readChat(mara, chatId)).toBeNull();
    for (const table of [poolChat, poolMessage, poolNotification, poolReport]) {
      const left = await db().select().from(table).where(eq(table.workspaceId, workspaceId!));
      expect(left).toEqual([]);
    }
  });

  it("does not come with the artist's contact, which is theirs alone", async () => {
    const { mara, artist, chatId, workspaceId } = await talk();
    await shareEmail({ userId: mara.userId, chatId, on: true });
    const contactId = await saveAsContact(artist, chatId);
    expect(await eraseContact(workspaceId!, contactId!, artist.userId)).toBe(true);
    expect(await readChat(artist, chatId)).toMatchObject({ contactId: null });
    expect(await texts(mara, chatId)).toEqual(["listener: Great drop."]);
  });

  it("does not stand in the way of somebody who leaves while they write", async () => {
    for (let round = 0; round < 6; round += 1) {
      const { mara, artist, entryId, chatId, say } = await talk();
      await Promise.all([
        sendMessage(mara, { chatId, entryId, text: "Bye" }),
        say(artist),
        blockChat(artist, { chatId, on: true }),
        blockChat(artist, { chatId, on: false }),
        leavePool({ userId: mara.userId, signedInAt: new Date() }),
      ]);
      expect(await readChat(artist, chatId)).toBeNull();
      expect(
        await db().select().from(listenerProfile).where(eq(listenerProfile.userId, mara.userId)),
      ).toEqual([]);
    }
  });

  it("comes a year after its last message", async () => {
    const { chatId, artist } = await talk();
    const age = (interval: string) =>
      db()
        .update(poolChat)
        .set({ lastMessageAt: sql`now() - ${interval}::interval` })
        .where(eq(poolChat.id, chatId));
    await age("12 months - 1 day");
    expect(await deleteOldChats()).toBe(0);
    expect(await readChat(artist, chatId)).not.toBeNull();
    await age("12 months 1 day");
    expect(await deleteOldChats()).toBe(1);
    expect(await readChat(artist, chatId)).toBeNull();
  });
});
