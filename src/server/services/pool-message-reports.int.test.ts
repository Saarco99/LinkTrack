import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { adminAuditEvent, poolChat, poolEntry, poolReport, user } from "@/server/db/schema";
import { REPORTS_A_DAY } from "@/server/domain/pool-reports";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import * as listeners from "./listeners";
import { putInPool } from "./pool";
import { readChat, sendMessage, unreadMessages, type ChatReader } from "./pool-chats";
import {
  clearOldReportedWords,
  decideAboutMessage,
  listReportedMessages,
  reportMessage,
} from "./pool-message-reports";
import { listReportedTracks, openReportsOf, reportTrack, streamForAdmin } from "./pool-reports";

beforeEach(async () => {
  vi.spyOn(listeners, "poolIsThereFor").mockResolvedValue(true);
  await db().delete(poolReport);
  await db().delete(poolEntry);
  await db().delete(poolChat);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const REPORT = { reason: "misleading", words: "An advert." } as const;
const personOf = async (userId: string) => {
  const [row] = await db()
    .select({ address: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, userId));
  return row!;
};

/** A chat in which the listener wrote these, and the artist answered. */
async function talk(written = ["Great drop.", "Buy my sample pack."]) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  const entryId = entry!.id;
  const mara: ChatReader = { userId: await createListener(), workspaceId: null };
  for (const text of written) await sendMessage(mara, { entryId, text });
  const [chat] = await db()
    .select({ id: poolChat.id })
    .from(poolChat)
    .where(eq(poolChat.listenerUserId, mara.userId));
  await sendMessage(artist, { chatId: chat!.id, text: "Send me money." });
  const view = async (who: ChatReader) => (await readChat(who, chat!.id))!.messages;
  const messages = await view(artist);
  const last = messages.filter(({ from }) => from === "listener").at(-1)!.id;
  const answer = messages.at(-1)!.id;
  return { artist, mara, trackId, entryId, chatId: chat!.id, view, messages, last, answer };
}
const waiting = async () => (await listReportedMessages({ waiting: true, page: 1 })).messages;
const decide = async (reportId: string, deleteBecause: string | null) =>
  decideAboutMessage({ reportId, adminUserId: (await createArtist()).userId, deleteBecause });

describe("a reported message", () => {
  it("reaches the admin once, with what came just before and nothing after", async () => {
    const seven = Array.from({ length: 7 }, (_, index) => `Number ${index + 1}`);
    const at = await talk(["One", "Two", "Three"]);
    const { artist, mara, chatId } = at;
    for (const text of seven) {
      await sendMessage(mara, { chatId, text });
      await sendMessage(artist, { chatId, text: `Answer to ${text}` });
    }
    const messages = await at.view(artist);
    const reported = messages.find(({ text }) => text === "Number 4")!;
    const report = () => reportMessage(artist, { messageId: reported.id, ...REPORT });
    expect(await report()).toMatchObject({ ok: true, reporter: await personOf(artist.userId) });
    expect(await report()).toEqual({ ok: false, code: "already" });
    expect(await waiting()).toEqual([
      {
        id: expect.any(String),
        ...REPORT,
        from: "listener",
        message: "Number 4",
        before: [
          { from: "artist", text: "Answer to Number 1" },
          { from: "listener", text: "Number 2" },
          { from: "artist", text: "Answer to Number 2" },
          { from: "listener", text: "Number 3" },
          { from: "artist", text: "Answer to Number 3" },
        ],
        isThere: true,
        writer: { userId: mara.userId, email: (await personOf(mara.userId)).address },
        reporterEmail: (await personOf(artist.userId)).address,
        decision: null,
        createdAt: expect.any(Date),
      },
    ]);
    // Only who reported it sees that.
    const marked = async (who: ChatReader) =>
      (await at.view(who)).filter((one) => one.reported).map(({ id }) => id);
    expect(await marked(artist)).toEqual([reported.id]);
    expect(await marked(mara)).toEqual([]);
  });

  it("stays apart from reported tracks", async () => {
    const { mara, trackId, entryId, answer } = await talk();
    expect(await reportMessage(mara, { messageId: answer, ...REPORT })).toMatchObject({ ok: true });
    expect((await listReportedTracks({ waiting: true, page: 1 })).tracks).toEqual([]);
    expect(await openReportsOf(mara.userId, [entryId])).toEqual(new Set());
    // A message is no reason to hear the music.
    expect((await streamForAdmin(trackId, null)).status).toBe(404);
    expect(await reportTrack({ userId: mara.userId, entryId, ...REPORT })).toMatchObject({
      ok: true,
    });
    expect((await listenerData(mara.userId))?.reports).toMatchObject([
      { about: "message", track: null, message: "Send me money." },
      { about: "track", track: "Night Drive", message: null },
    ]);
  });

  it("can only be reported by the one who got it, and not without end", async () => {
    const { artist, mara, last, answer } = await talk();
    const gone = { ok: false, code: "gone" };
    const strangers = [
      await createArtist(),
      { userId: await createListener(), workspaceId: null },
    ] as const;
    for (const who of strangers) {
      for (const messageId of [last, answer, randomUUID()]) {
        expect(await reportMessage(who, { messageId, ...REPORT })).toEqual(gone);
      }
    }
    // Not their own words.
    expect(await reportMessage(artist, { messageId: answer, ...REPORT })).toEqual(gone);
    expect(await reportMessage(mara, { messageId: last, ...REPORT })).toEqual(gone);
    await db()
      .insert(poolReport)
      .values(
        Array.from({ length: REPORTS_A_DAY }, () => ({
          workspaceId: artist.workspaceId,
          aboutMessage: true,
          reporterUserId: artist.userId,
          reason: "other" as const,
          decidedAt: new Date(),
          decision: "kept" as const,
        })),
      );
    expect(await reportMessage(artist, { messageId: last, ...REPORT })).toEqual({
      ok: false,
      code: "too_many",
    });
  });

  it.each(["artist", "listener"] as const)(
    "from the %s is deleted once, and both sides see that",
    async (from) => {
      const at = await talk();
      const [writer, reporter] = from === "artist" ? [at.artist, at.mara] : [at.mara, at.artist];
      const messageId = from === "artist" ? at.answer : at.last;
      await reportMessage(reporter, { messageId, ...REPORT });
      const [report] = await waiting();
      // Two admins at once: one decides, and everybody is told one time.
      const because = "It is an advert.";
      const answers = await Promise.all([decide(report!.id, because), decide(report!.id, because)]);
      expect(answers.filter(Boolean)).toEqual([
        { writer: await personOf(writer.userId), reporter: await personOf(reporter.userId) },
      ]);
      for (const who of [writer, reporter]) {
        const one = (await at.view(who)).find(({ id }) => id === messageId);
        expect(one).toMatchObject({ text: null, reported: false });
      }
      // Nothing to read, so it does not wait as new.
      if (from === "artist") expect(await unreadMessages(at.mara)).toEqual([]);
      expect(await reportMessage(reporter, { messageId, ...REPORT })).toEqual({
        ok: false,
        code: "gone",
      });
      const events = await db()
        .select()
        .from(adminAuditEvent)
        .where(eq(adminAuditEvent.targetId, writer.userId));
      expect(events).toMatchObject([{ action: "pool_message_deleted", note: because }]);
      expect(await listReportedMessages({ waiting: false, page: 1 })).toMatchObject({
        messages: [{ id: report!.id, decision: "taken_out", isThere: false }],
      });
    },
  );

  it("can stay, and nobody but the reporter is told", async () => {
    const { artist, last, view } = await talk();
    await reportMessage(artist, { messageId: last, ...REPORT });
    expect(await decide((await waiting())[0]!.id, null)).toEqual({
      writer: null,
      reporter: await personOf(artist.userId),
    });
    expect((await view(artist)).find(({ id }) => id === last)).toMatchObject({
      text: "Buy my sample pack.",
      reported: false,
    });
  });
});

describe("somebody who leaves", () => {
  it("takes what they wrote out of the reports about them, which can still be closed", async () => {
    const { artist, mara, last } = await talk();
    await reportMessage(artist, { messageId: last, ...REPORT });
    await leavePool({ userId: mara.userId, signedInAt: new Date() });
    const [report] = await waiting();
    expect(report).toMatchObject({
      message: null,
      before: [],
      writer: null,
      isThere: false,
      words: "An advert.",
    });
    expect(await decide(report!.id, "It is an advert.")).toEqual({
      writer: null,
      reporter: await personOf(artist.userId),
    });
  });

  it("leaves what an artist wrote, without their own words and name", async () => {
    const { artist, mara, answer } = await talk();
    // An artist's account that stays when the listener side goes.
    await reportMessage(mara, { messageId: answer, ...REPORT });
    const next = await talk();
    await saveListenerProfile(next.artist.userId, {
      publicName: "Nova",
      role: "dj",
      genres: ["techno"],
    });
    await reportMessage(next.artist, { messageId: next.last, ...REPORT });
    await leavePool({ userId: mara.userId, signedInAt: new Date() });
    await leavePool({ userId: next.artist.userId, signedInAt: new Date() });
    expect(await waiting()).toMatchObject([
      {
        from: "artist",
        message: "Send me money.",
        before: [],
        reporterEmail: null,
        writer: { userId: artist.userId },
      },
      // They reported this one as an artist, who is still there.
      {
        from: "listener",
        message: "Buy my sample pack.",
        reporterEmail: (await personOf(next.artist.userId)).address,
      },
    ]);
  });

  it("does not stand in the way of a report", async () => {
    for (let round = 0; round < 6; round += 1) {
      const { artist, mara, last } = await talk();
      await Promise.all([
        reportMessage(artist, { messageId: last, ...REPORT }),
        leavePool({ userId: mara.userId, signedInAt: new Date() }),
      ]);
      const left = await db()
        .select()
        .from(poolReport)
        .where(eq(poolReport.workspaceId, artist.workspaceId));
      // Reported before they left, or not at all; their words are gone in both.
      expect(left[0]?.message ?? null).toBeNull();
      expect(left[0]?.messagesBefore ?? null).toBeNull();
    }
  });

  it("does not stand in the way of a decision", async () => {
    for (let round = 0; round < 6; round += 1) {
      const next = await talk();
      await reportMessage(next.artist, { messageId: next.last, ...REPORT });
      const open = (await waiting()).find(({ writer }) => writer?.userId === next.mara.userId)!;
      const [, decided] = await Promise.all([
        leavePool({ userId: next.mara.userId, signedInAt: new Date() }),
        decide(open.id, "It is an advert."),
      ]);
      expect(decided).not.toBeNull();
    }
  });
});

it("forgets the words of a decided report after a year, and of no other", async () => {
  const [old, recent, open] = [await talk(), await talk(), await talk()];
  for (const { artist, last } of [old, recent, open]) {
    await reportMessage(artist, { messageId: last, ...REPORT });
  }
  for (const { id, writer } of await waiting()) {
    if (writer?.userId !== open.mara.userId) await decide(id, null);
  }
  await db()
    .update(poolReport)
    .set({ decidedAt: sql`now() - interval '13 months'` })
    .where(eq(poolReport.workspaceId, old.artist.workspaceId));
  await clearOldReportedWords();
  const decided = (await listReportedMessages({ waiting: false, page: 1 })).messages;
  expect(decided.map(({ message }) => message)).toEqual(["Buy my sample pack.", null]);
  expect(decided[1]).toMatchObject({ before: [], decision: "kept" });
  expect(await waiting()).toMatchObject([{ message: "Buy my sample pack." }]);
});
