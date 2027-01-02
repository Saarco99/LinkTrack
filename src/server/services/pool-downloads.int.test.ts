import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, count, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createArtist,
  createListener,
  createRegular,
  createUploaded,
} from "@tests/integration/pool";
import { createFakeMarkingTool, type FakeMarkingTool } from "@tests/support/fake-marking";
import { signDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  downloadMark,
  listenerProfile,
  poolBlock,
  poolChat,
  poolChatBlock,
  poolDownload,
  poolEntry,
  poolMessage,
  poolNotification,
  user,
  workspace,
} from "@/server/db/schema";
import { DOWNLOADS_A_DAY, type PoolDownloads } from "@/server/domain/pool-download";
import { leakFiles } from "@/server/storage/leak-files";
import { checkLeakedFile } from "./leak-checks";
import { leavePool, listenerData } from "./listeners";
import * as listeners from "./listeners";
import { putInPool, setDownloads, setTakesMessages, takeOutOfPool } from "./pool";
import {
  answerDownload,
  askForDownload,
  blockChat,
  deleteOldChats,
  listChats,
  readChat,
  sendMessage,
  unreadMessages,
  writersAbout,
  type ChatReader,
} from "./pool-chats";
import {
  deleteOldDownloads,
  downloadOffers,
  readDownloadAccess,
  sendPoolDownload,
  startPoolDownload,
  trackDownloads,
} from "./pool-downloads";
import { readCopyProgress } from "./listener-copies";
import { clearHistory } from "./pool-history";
import { listNews } from "./pool-news";
import { poolResults } from "./pool-results";

let tool: FakeMarkingTool;
beforeEach(async () => {
  tool = createFakeMarkingTool();
  vi.spyOn(listeners, "poolIsThereFor").mockResolvedValue(true);
  await db().delete(poolEntry);
  await db().delete(poolChat);
  await db().delete(poolDownload);
});
afterAll(async () => {
  vi.restoreAllMocks();
  await rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true });
});

/** The MP3 copy, with room for the made-up mark. */
const COPY = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(20_000, 0x55)]);

async function inThePool(
  downloads?: PoolDownloads,
  downloadFile?: "upload" | "mp3",
  copy: Buffer = COPY,
) {
  const owner = await createArtist();
  const trackId = await createUploaded(owner.workspaceId, "Night Drive", copy);
  await putInPool({ ...owner, trackId, genres: ["techno"], days: 14, downloads, downloadFile });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...owner, artist: owner as ChatReader, trackId, entryId: entry!.id };
}
type Stay = Awaited<ReturnType<typeof inThePool>>;

const offer = async (userId: string, entryId: string) =>
  (await downloadOffers(userId, [entryId], { tool })).get(entryId) ?? null;
const start = (userId: string, entryId: string) => startPoolDownload({ userId, entryId }, { tool });
/** What the address gives this listener; null when it gives nothing. */
async function fileAt(location: string, userId: string, entryId: string) {
  const query = new URL(location, "http://localhost").searchParams;
  const [expires, signature] = [query.get("expires"), query.get("signature")];
  const response = await sendPoolDownload(
    { userId, entryId, expires, signature, range: null },
    { tool },
  );
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
}
async function download(userId: string, entryId: string) {
  const started = await start(userId, entryId);
  return started.ok ? fileAt(started.location, userId, entryId) : null;
}
/** The listener asks. The id of the question. */
async function ask(userId: string, entryId: string, words = "") {
  const asked = await askForDownload(userId, { entryId, words });
  if (!asked.ok) throw new Error(`not asked: ${asked.code}`);
  const [question] = await db()
    .select()
    .from(poolMessage)
    .where(and(eq(poolMessage.chatId, asked.chatId), eq(poolMessage.entryId, entryId)));
  return { chatId: asked.chatId, messageId: question!.id };
}
const downloadsOf = async (userId: string) => {
  const [row] = await db()
    .select({ value: count() })
    .from(poolDownload)
    .where(eq(poolDownload.userId, userId));
  return row!.value;
};
async function whoseCopy(workspaceId: string, file: Buffer) {
  const id = randomUUID();
  const place = leakFiles().path(id);
  await mkdir(path.dirname(place), { recursive: true });
  await writeFile(place, file);
  return checkLeakedFile(workspaceId, id, { tool });
}

describe("who may download", () => {
  it("asks the artist unless they chose something else, and offers the MP3", async () => {
    const { entryId } = await inThePool();
    const listener = await createRegular();
    expect(await offer(listener, entryId)).toEqual({ state: "ask", format: "mp3", marked: true });
    expect(await start(listener, entryId)).toEqual({ ok: false, reason: "unavailable" });
    expect(await downloadsOf(listener)).toBe(0);
  });

  it("asks the artist also about a track that was in before they could choose", async () => {
    const { workspaceId, trackId } = await inThePool();
    await db().delete(poolEntry);
    const [old] = await db()
      .insert(poolEntry)
      .values({
        workspaceId,
        trackId,
        title: "Night Drive",
        genres: ["techno"],
        endsAt: sql`now() + interval '7 days'`,
      })
      .returning();
    const listener = await createRegular();
    expect(old).toMatchObject({ downloads: "ask", downloadFile: "mp3" });
    expect(await offer(listener, old!.id)).toMatchObject({ state: "ask" });
    expect((await start(listener, old!.id)).ok).toBe(false);
  });

  it("gives everybody their own marked copy when the artist says so", async () => {
    const stay = await inThePool("everybody", "upload");
    const [mara, juno] = [await createRegular(), await createRegular()];
    expect(await offer(mara, stay.entryId)).toEqual({ state: "open", format: "wav", marked: true });
    const copies = [await download(mara, stay.entryId), await download(juno, stay.entryId)];
    expect(copies.every((copy) => copy !== null)).toBe(true);
    expect(copies[0]!.equals(copies[1]!)).toBe(false);
    // The same person has one mark for the track, however often they come.
    await download(mara, stay.entryId);
    const marks = await db()
      .select()
      .from(downloadMark)
      .where(eq(downloadMark.trackId, stay.trackId));
    expect(marks.map((mark) => mark.listenerUserId).sort()).toEqual([mara, juno].sort());
    expect(marks.every((mark) => mark.fromPool && mark.firstDownloadedAt !== null)).toBe(true);
  });

  it("offers nothing to the artist of the track", async () => {
    const { entryId, userId } = await inThePool("everybody");
    await db()
      .insert(listenerProfile)
      .values({ userId, publicName: "Nova", role: "producer", promiseVersion: 1 });
    await db()
      .update(user)
      .set({ createdAt: sql`now() - interval '3 days'` })
      .where(eq(user.id, userId));
    expect(await offer(userId, entryId)).toBeNull();
    expect((await start(userId, entryId)).ok).toBe(false);
  });

  it("waits for the first day and for the promise", async () => {
    const { entryId } = await inThePool("everybody");
    const listener = await createListener();
    expect((await readDownloadAccess(listener, entryId))?.state).toBe("new_account");
    expect((await start(listener, entryId)).ok).toBe(false);
    await db()
      .update(user)
      .set({ createdAt: sql`now() - interval '3 days'` })
      .where(eq(user.id, listener));
    expect((await readDownloadAccess(listener, entryId))?.state).toBe("promise");
    expect((await start(listener, entryId)).ok).toBe(false);
  });

  it("does not send a file whose mark could not be made, and counts nothing", async () => {
    const { entryId } = await inThePool("everybody");
    const listener = await createRegular();
    tool.broken = true;
    expect(await start(listener, entryId)).toEqual({ ok: false, reason: "not_prepared" });
    expect(await downloadsOf(listener)).toBe(0);
  });

  it("makes one copy at a time for a listener, also when they stop waiting for it", async () => {
    tool = createFakeMarkingTool({ delayMs: 400 });
    const [first, second] = [await inThePool("everybody"), await inThePool("everybody")];
    const [mara, juno] = [await createRegular(), await createRegular()];
    const gone = new AbortController();
    const left = startPoolDownload(
      { userId: mara, entryId: first.entryId, signal: gone.signal },
      { tool },
    );
    await vi.waitFor(() => expect(tool.added).toHaveLength(1));
    gone.abort();
    expect(await start(mara, second.entryId)).toEqual({ ok: false, reason: "not_prepared" });
    expect(tool.added).toHaveLength(1);
    // Somebody else is not held up by it.
    expect((await start(juno, second.entryId)).ok).toBe(true);
    expect(await left).toEqual({ ok: false, reason: "unavailable" });
    expect(await downloadsOf(mara)).toBe(0);
    expect((await start(mara, second.entryId)).ok).toBe(true);
  });

  it("says how far a copy is and how many come before it, to the one who waits for it", async () => {
    tool = createFakeMarkingTool({ delayMs: 400 });
    const [first, second] = [await inThePool("everybody"), await inThePool("everybody")];
    const [mara, juno] = [await createRegular(), await createRegular()];
    expect(readCopyProgress(mara, first.entryId)).toBeNull();
    const made = start(mara, first.entryId);
    await vi.waitFor(() => expect(tool.added).toHaveLength(1));
    const next = start(juno, second.entryId);
    await vi.waitFor(() =>
      expect(readCopyProgress(juno, second.entryId)).toMatchObject({ ahead: 1, percent: 0 }),
    );
    expect(readCopyProgress(mara, first.entryId)).toMatchObject({ ahead: 0 });
    // Nobody hears of a copy that is not theirs.
    expect(readCopyProgress(juno, first.entryId)).toBeNull();
    expect((await made).ok).toBe(true);
    await vi.waitFor(() =>
      expect(readCopyProgress(juno, second.entryId)).toMatchObject({ ahead: 0 }),
    );
    expect((await next).ok).toBe(true);
    expect(readCopyProgress(mara, first.entryId)).toBeNull();
  });

  it("sends the file as it is on a server that marks nothing, and says nothing of marks", async () => {
    const { entryId } = await inThePool("everybody", "upload");
    const listener = await createRegular();
    const offers = await downloadOffers(listener, [entryId], { tool: null });
    expect(offers.get(entryId)).toEqual({ state: "open", format: "wav", marked: false });
    const started = await startPoolDownload({ userId: listener, entryId }, { tool: null });
    expect(started.ok).toBe(true);
    expect(await downloadsOf(listener)).toBe(1);
  });
});

describe("the address of a download", () => {
  it("works for the listener it was made for, and for that track", async () => {
    const [stay, other] = [await inThePool("everybody"), await inThePool("everybody")];
    const [mara, juno] = [await createRegular(), await createRegular()];
    const started = await start(mara, stay.entryId);
    if (!started.ok) throw new Error("no download");
    expect(await fileAt(started.location, juno, stay.entryId)).toBeNull();
    expect(await fileAt(started.location, mara, other.entryId)).toBeNull();
    expect(await fileAt(started.location, mara, stay.entryId)).not.toBeNull();
    // Nor does one that ran out.
    const old = signDownload(
      { linkId: stay.entryId, trackId: mara },
      new Date(Date.now() - 3_600_000),
    );
    const query = `?expires=${old.expires}&signature=${old.signature}`;
    expect(await fileAt(query, mara, stay.entryId)).toBeNull();
  });

  it.each<[string, (stay: Stay, listener: string) => Promise<unknown>]>([
    ["the artist takes the track out", (stay) => takeOutOfPool(stay.workspaceId, stay.trackId)],
    [
      "an admin takes it out",
      (stay) =>
        db()
          .update(poolEntry)
          .set({ removedAt: new Date(), removedReason: "Not theirs" })
          .where(eq(poolEntry.id, stay.entryId)),
    ],
    [
      "its time is over",
      (stay) =>
        db()
          .update(poolEntry)
          .set({ startsAt: sql`now() - interval '2 days'`, endsAt: sql`now() - interval '1 day'` })
          .where(eq(poolEntry.id, stay.entryId)),
    ],
    [
      "the artist wants to be asked",
      (stay) =>
        setDownloads(stay.workspaceId, stay.trackId, { downloads: "ask", downloadFile: "mp3" }),
    ],
    [
      "the artist allows nobody",
      (stay) =>
        setDownloads(stay.workspaceId, stay.trackId, { downloads: "nobody", downloadFile: "mp3" }),
    ],
    [
      "the artist's account is blocked from the pool",
      (stay) => db().insert(poolBlock).values({ userId: stay.userId, reason: "Not their music" }),
    ],
    [
      "the artist blocked the listener",
      (stay, listener) =>
        db().insert(poolChatBlock).values({ workspaceId: stay.workspaceId, userId: listener }),
    ],
  ])("stops when %s", async (_case, change) => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    const started = await start(listener, stay.entryId);
    if (!started.ok) throw new Error("no download");
    await change(stay, listener);
    expect(await fileAt(started.location, listener, stay.entryId)).toBeNull();
    expect(await start(listener, stay.entryId)).toEqual({ ok: false, reason: "unavailable" });
    expect((await offer(listener, stay.entryId))?.state).not.toBe("open");
  });
});

describe("a change of mind halfway", () => {
  const close = (stay: Stay) =>
    setDownloads(stay.workspaceId, stay.trackId, { downloads: "nobody", downloadFile: "mp3" });

  it("gives nothing when it comes while the copy is made, and counts nothing", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    const add = tool.add;
    tool.add = async (work) => {
      await close(stay);
      return add(work);
    };
    expect(await start(listener, stay.entryId)).toEqual({ ok: false, reason: "unavailable" });
    expect(tool.added).toHaveLength(1);
    expect(await downloadsOf(listener)).toBe(0);
  });

  it("ends a file that is on its way", async () => {
    const long = Buffer.concat([COPY, Buffer.alloc(3_000_000, 0x55)]);
    const stay = await inThePool("everybody", "mp3", long);
    const listener = await createRegular();
    const started = await start(listener, stay.entryId);
    if (!started.ok) throw new Error("no download");
    const query = new URL(started.location, "http://localhost").searchParams;
    const response = await sendPoolDownload(
      {
        userId: listener,
        entryId: stay.entryId,
        expires: query.get("expires"),
        signature: query.get("signature"),
        range: null,
      },
      { tool },
    );
    const reader = response.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await close(stay);
    const later = performance.now() + 60_000;
    const clock = vi.spyOn(performance, "now").mockReturnValue(later);
    await expect(
      (async () => {
        while (!(await reader.read()).done);
      })(),
    ).rejects.toThrow();
    clock.mockRestore();
  });
});

describe("the day's number", () => {
  async function had(listener: string, stay: Stay, downloads: number, daysAgo = 0) {
    await db()
      .insert(poolDownload)
      .values(
        Array.from({ length: downloads }, () => ({
          workspaceId: stay.workspaceId,
          entryId: stay.entryId,
          userId: listener,
          downloadedAt: sql`now() - make_interval(days => ${daysAgo})`,
        })),
      );
  }

  it("holds with many requests at once", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    await had(listener, stay, DOWNLOADS_A_DAY - 2);
    const answers: Awaited<ReturnType<typeof start>>[] = [];
    // One copy at a time gets through, so each round brings one or two.
    for (let round = 0; round < 3; round += 1) {
      answers.push(
        ...(await Promise.all(Array.from({ length: 8 }, () => start(listener, stay.entryId)))),
      );
    }
    expect(answers.filter(({ ok }) => ok)).toHaveLength(2);
    expect(await downloadsOf(listener)).toBe(DOWNLOADS_A_DAY);
    expect((await readDownloadAccess(listener, stay.entryId))?.state).toBe("used_up");
  });

  it("counts today only, for each listener, and clearing the history gives nothing back", async () => {
    const stay = await inThePool("everybody");
    const [mara, juno] = [await createRegular(), await createRegular()];
    await had(mara, stay, DOWNLOADS_A_DAY);
    await had(juno, stay, DOWNLOADS_A_DAY, 1);
    await clearHistory(mara);
    expect((await start(mara, stay.entryId)).ok).toBe(false);
    expect((await start(juno, stay.entryId)).ok).toBe(true);
  });
});

describe("a question for a download", () => {
  it("reaches the artist once, and a yes opens the download and is told", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId, "For my Friday show");
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "asked" });
    // A second press, and two at once, change nothing.
    await Promise.all([ask(listener, stay.entryId, "Again"), ask(listener, stay.entryId)]);
    expect(await unreadMessages(stay.artist)).toHaveLength(1);
    const { chats } = await listChats(stay.artist, 1);
    expect(chats[0]?.last).toEqual({
      from: "listener",
      text: "For my Friday show",
      asksDownload: true,
    });
    expect((await readChat(stay.artist, chatId))?.messages[0]).toMatchObject({
      text: "For my Friday show",
      question: "waiting",
      track: "Night Drive",
    });
    expect((await start(listener, stay.entryId)).ok).toBe(false);

    expect(await answerDownload(stay.artist, { messageId, allow: true })).toBe(chatId);
    await answerDownload(stay.artist, { messageId, allow: true });
    const { news } = await listNews(listener, 1);
    expect(news).toMatchObject([{ kind: "download_allowed", entryId: stay.entryId }]);
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "open" });
    expect(await download(listener, stay.entryId)).not.toBeNull();
    const who: ChatReader = { userId: listener, workspaceId: null };
    expect((await readChat(who, chatId))?.messages[0]?.question).toBe("allowed");
  });

  it("does not tell the listener about a not now, and a yes may still come", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId);
    await answerDownload(stay.artist, { messageId, allow: false });
    expect((await readChat(stay.artist, chatId))?.messages[0]?.question).toBe("declined");
    const who: ChatReader = { userId: listener, workspaceId: null };
    expect((await readChat(who, chatId))?.messages[0]?.question).toBe("waiting");
    expect(await unreadMessages(who)).toEqual([]);
    expect((await listNews(listener, 1)).news).toEqual([]);
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "asked" });
    const told = JSON.stringify(await listenerData(listener));
    expect(told).not.toMatch(/declined/i);
    expect(JSON.stringify(await listenerData(stay.userId, stay.workspaceId))).toMatch(
      /"declinedAt":"/,
    );
    await answerDownload(stay.artist, { messageId, allow: true });
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "open" });
    // A yes that was given stays.
    await answerDownload(stay.artist, { messageId, allow: false });
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "open" });
  });

  it("opens the download for the person who asked, and nobody else", async () => {
    const stay = await inThePool();
    const [mara, juno] = [await createRegular(), await createRegular()];
    const { messageId } = await ask(mara, stay.entryId);
    await ask(juno, stay.entryId);
    await answerDownload(stay.artist, { messageId, allow: true });
    expect((await start(juno, stay.entryId)).ok).toBe(false);
    expect((await start(mara, stay.entryId)).ok).toBe(true);
  });

  it("is answered by the artist of the track alone", async () => {
    const stay = await inThePool();
    const [listener, stranger] = [await createRegular(), await createArtist()];
    const { messageId } = await ask(listener, stay.entryId);
    for (const who of [stranger, { userId: listener, workspaceId: null }]) {
      expect(await answerDownload(who, { messageId, allow: true })).toBeNull();
    }
    expect(await offer(listener, stay.entryId)).toMatchObject({ state: "asked" });
  });

  it("may be asked where messages are off, and says nothing under who wrote", async () => {
    const stay = await inThePool();
    await setTakesMessages(stay.workspaceId, stay.trackId, false);
    const listener = await createRegular();
    await ask(listener, stay.entryId, "Please");
    expect(await writersAbout(stay.workspaceId, stay.trackId)).toEqual([]);
  });

  it.each(["artist", "listener"] as const)("ends with a block by the %s", async (side) => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId);
    const them: ChatReader = { userId: listener, workspaceId: null };
    await blockChat(side === "artist" ? stay.artist : them, { chatId, on: true });
    expect(await answerDownload(stay.artist, { messageId, allow: true })).toBeNull();
    expect((await listNews(listener, 1)).news).toEqual([]);
    await setDownloads(stay.workspaceId, stay.trackId, {
      downloads: "everybody",
      downloadFile: "mp3",
    });
    expect(await offer(listener, stay.entryId)).toBeNull();
    expect((await start(listener, stay.entryId)).ok).toBe(false);
  });

  it("counts as one of three messages in a row, and a yes as an answer", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId);
    const who: ChatReader = { userId: listener, workspaceId: null };
    await sendMessage(who, { chatId, text: "One" });
    await sendMessage(who, { chatId, text: "Two" });
    expect((await readChat(who, chatId))?.problem).toBe("wait");
    await answerDownload(stay.artist, { messageId, allow: false });
    expect((await readChat(who, chatId))?.problem).toBe("wait");
    await answerDownload(stay.artist, { messageId, allow: true });
    expect((await readChat(who, chatId))?.problem).toBeNull();
    expect((await readChat(stay.artist, chatId))?.problem).toBeNull();
  });

  it("is not needed any more once everybody may download", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    await setDownloads(stay.workspaceId, stay.trackId, {
      downloads: "everybody",
      downloadFile: "mp3",
    });
    expect(await askForDownload(listener, { entryId: stay.entryId, words: "" })).toEqual({
      ok: false,
      code: "open",
    });
  });

  it("promises nothing any more after a yes, once nobody may download", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId);
    await answerDownload(stay.artist, { messageId, allow: true });
    const sides = [stay.artist, { userId: listener, workspaceId: null }];
    const states = async () =>
      Promise.all(
        sides.map(async (who) => (await readChat(who, chatId))?.messages.at(-1)?.question),
      );
    expect(await states()).toEqual(["allowed", "allowed"]);
    await setDownloads(stay.workspaceId, stay.trackId, {
      downloads: "nobody",
      downloadFile: "mp3",
    });
    expect(await states()).toEqual(["over", "over"]);
  });

  it("does not show the name of somebody an admin shut out", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    await ask(listener, stay.entryId);
    const asked = async () => (await trackDownloads(stay.workspaceId, stay.trackId)).asked;
    expect(await asked()).toHaveLength(1);
    await db().insert(poolBlock).values({ userId: listener, reason: "An advert as a name" });
    expect(await asked()).toEqual([]);
  });

  it("cannot be answered once the track has left", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId);
    await takeOutOfPool(stay.workspaceId, stay.trackId);
    expect((await readChat(stay.artist, chatId))?.messages[0]?.question).toBe("over");
    expect(await answerDownload(stay.artist, { messageId, allow: true })).toBeNull();
  });
});

describe("a copy that turned up", () => {
  it("leads to the listener, in the artist's workspace alone", async () => {
    const [stay, other] = [await inThePool("everybody"), await inThePool("everybody")];
    const [mara, juno] = [await createRegular(), await createRegular()];
    await db()
      .update(listenerProfile)
      .set({ publicName: "Juno" })
      .where(eq(listenerProfile.userId, juno));
    const file = await download(juno, stay.entryId);
    await download(mara, stay.entryId);
    const found = await whoseCopy(stay.workspaceId, file!);
    expect(found).toMatchObject({
      state: "done",
      matches: [{ trackId: stay.trackId, recipientName: "Juno", fromPool: true, contactId: null }],
    });
    await download(mara, other.entryId);
    expect(await whoseCopy(other.workspaceId, file!)).toEqual({ state: "done", matches: [] });
  });

  it("is known as one of somebody who left, without a name or a time", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    const file = await download(listener, stay.entryId);
    await leavePool({ userId: listener, signedInAt: new Date() });
    expect(await whoseCopy(stay.workspaceId, file!)).toMatchObject({
      state: "done",
      matches: [{ recipientName: null, firstDownloadedAt: null, fromPool: true }],
    });
    const [mark] = await db()
      .select()
      .from(downloadMark)
      .where(eq(downloadMark.trackId, stay.trackId));
    expect(mark).toMatchObject({ listenerUserId: null, lastDownloadedAt: null });
  });
});

describe("what is kept", () => {
  it("shows the artist who asked and who downloaded, and both have it in their data", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { chatId, messageId } = await ask(listener, stay.entryId, "Please");
    await answerDownload(stay.artist, { messageId, allow: true });
    await download(listener, stay.entryId);
    await download(listener, stay.entryId);
    const mara = { userId: listener, name: "Mara", role: "dj", chatId };
    expect(await trackDownloads(stay.workspaceId, stay.trackId)).toMatchObject({
      asked: [{ ...mara, answer: "allowed" }],
      downloaded: [{ ...mara, times: 2, at: expect.any(Date) }],
      left: 0,
    });
    expect((await listenerData(listener))?.downloaded).toMatchObject([
      { track: "Night Drive" },
      { track: "Night Drive" },
    ]);
    const artists = await listenerData(stay.userId, stay.workspaceId);
    expect(artists?.downloadedByListeners).toHaveLength(2);
    expect(JSON.stringify(artists)).not.toContain("mara-");
    // Another artist sees none of it.
    const other = await createArtist();
    expect((await trackDownloads(other.workspaceId, stay.trackId)).downloaded).toEqual([]);
  });

  it("goes with a listener who leaves, but for a number", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { messageId } = await ask(listener, stay.entryId);
    await answerDownload(stay.artist, { messageId, allow: true });
    await download(listener, stay.entryId);
    await download(listener, stay.entryId);
    await leavePool({ userId: listener, signedInAt: new Date() });
    expect(await trackDownloads(stay.workspaceId, stay.trackId)).toEqual({
      asked: [],
      downloaded: [],
      left: 1,
    });
    expect(await poolResults(stay.workspaceId, stay.trackId)).toMatchObject({ listeners: 0 });
  });

  it("goes with the workspace", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    await download(listener, stay.entryId);
    await db().delete(workspace).where(eq(workspace.id, stay.workspaceId));
    expect(await downloadsOf(listener)).toBe(0);
    expect(
      await db().select().from(downloadMark).where(eq(downloadMark.listenerUserId, listener)),
    ).toEqual([]);
  });

  it("goes after a year, and not before", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    await download(listener, stay.entryId);
    await download(listener, stay.entryId);
    const [one] = await db().select().from(poolDownload);
    await db()
      .update(poolDownload)
      .set({ downloadedAt: sql`now() - interval '13 months'` })
      .where(eq(poolDownload.id, one!.id));
    await deleteOldDownloads();
    expect(await downloadsOf(listener)).toBe(1);
    expect(await deleteOldChats()).toBe(0);
  });

  it("keeps the mark after a year, without its times, and says so to the listener", async () => {
    const stay = await inThePool("everybody");
    const listener = await createRegular();
    const file = await download(listener, stay.entryId);
    const ofThisCopy = eq(downloadMark.trackId, stay.trackId);
    const old = sql`now() - interval '13 months'`;
    await deleteOldDownloads();
    const [young] = await db().select().from(downloadMark).where(ofThisCopy);
    expect(young?.lastDownloadedAt).toBeInstanceOf(Date);
    await db()
      .update(downloadMark)
      .set({ firstDownloadedAt: old, lastDownloadedAt: old })
      .where(ofThisCopy);
    await db().update(poolDownload).set({ downloadedAt: old });
    await deleteOldDownloads();
    expect(await listenerData(listener)).toMatchObject({
      downloaded: [],
      markedCopies: [{ track: "Night Drive" }],
    });
    expect(await whoseCopy(stay.workspaceId, file!)).toMatchObject({
      matches: [{ recipientName: "Mara", firstDownloadedAt: null }],
    });
  });

  it("keeps a question and its answer in one row, once for each stay", async () => {
    const stay = await inThePool();
    const listener = await createRegular();
    const { messageId } = await ask(listener, stay.entryId);
    const both = { allowedAt: new Date(), declinedAt: new Date() };
    await expect(
      db().update(poolMessage).set(both).where(eq(poolMessage.id, messageId)),
    ).rejects.toThrow();
    expect(await db().select().from(poolNotification)).toEqual([]);
  });
});
