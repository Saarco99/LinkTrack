import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { adminAuditEvent, poolEntry, poolReaction, poolReport, user } from "@/server/db/schema";
import { REPORTS_A_DAY } from "@/server/domain/pool-reports";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import { decideAboutComment, listReportedComments, reportComment } from "./pool-comment-reports";
import {
  blockFromPool,
  listReportedTracks,
  openReportsOf,
  reportTrack,
  streamForAdmin,
} from "./pool-reports";
import {
  marksOf,
  notesForArtist,
  poolResults,
  reactInPool,
  shownToArtists,
  writeToArtist,
} from "./pool-results";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(artist?: Awaited<ReturnType<typeof createArtist>>) {
  const owner = artist ?? (await createArtist());
  const trackId = await createUploaded(owner.workspaceId);
  await putInPool({ ...owner, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...owner, trackId, entryId: entry!.id };
}

const personOf = async (userId: string) => {
  const [row] = await db()
    .select({ address: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, userId));
  return row!;
};
const contact = (userId: string, entryId: string, on: boolean) =>
  reactInPool({ userId, entryId, reaction: "contact", on });
const REPORT = { reason: "misleading", words: "An advert." } as const;

/** A track with one comment on it, as the artist sees it. */
async function commented(comment = "Buy my sample pack.") {
  const at = await inThePool();
  const mara = await createListener();
  await writeToArtist({ userId: mara, entryId: at.entryId, comment });
  const [note] = await notesForArtist(at.workspaceId, at.trackId);
  const report = () =>
    reportComment({
      workspaceId: at.workspaceId,
      userId: at.userId,
      noteId: note!.id,
      ...REPORT,
    });
  return { ...at, mara, noteId: note!.id, report };
}

describe("what the artist reads", () => {
  it("names only listeners who wrote or let the artist contact them", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const [quiet, writes, open] = [
      await createListener(),
      await createListener(),
      await createListener(),
    ];
    await reactInPool({ userId: quiet, entryId, reaction: "like", on: true });
    expect(await notesForArtist(workspaceId, trackId)).toEqual([]);

    expect(await writeToArtist({ userId: writes, entryId, comment: "Great drop." })).toBe("saved");
    await contact(open, entryId, true);
    const notes = await notesForArtist(workspaceId, trackId);
    expect(notes).toMatchObject([
      { name: "Mara", role: "dj", comment: null, email: (await personOf(open)).address },
      // The address stays hidden from an artist who only got a comment.
      { name: "Mara", role: "dj", comment: "Great drop.", email: null, reported: false },
    ]);
    expect(notes[0]!.at).toBeInstanceOf(Date);
    expect(JSON.stringify(notes)).not.toContain(writes);
    // Neither one is a like.
    expect(await poolResults(workspaceId, trackId)).toMatchObject({ likes: 1, wouldPlay: 0 });

    const other = await createArtist();
    expect(await notesForArtist(other.workspaceId, trackId)).toEqual([]);
  });

  it("loses the address when the listener takes it back, and the note with the words", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createListener();
    await contact(mara, entryId, true);
    await writeToArtist({ userId: mara, entryId, comment: "First." });
    await writeToArtist({ userId: mara, entryId, comment: "Second." });
    await contact(mara, entryId, false);
    expect(await notesForArtist(workspaceId, trackId)).toMatchObject([
      { comment: "Second.", email: null },
    ]);
    expect((await marksOf(mara, [entryId])).get(entryId)).toMatchObject({
      contact: false,
      comment: "Second.",
      commentRemoved: false,
    });
    await writeToArtist({ userId: mara, entryId, comment: null });
    expect(await notesForArtist(workspaceId, trackId)).toEqual([]);
    expect(await db().select().from(poolReaction)).toEqual([]);
  });

  it("stays readable after the stay, but nobody writes any more", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createListener();
    await writeToArtist({ userId: mara, entryId, comment: "Great drop." });
    await takeOutOfPool(workspaceId, trackId);
    expect(await writeToArtist({ userId: mara, entryId, comment: "Too late." })).toBe("gone");
    expect(await contact(mara, entryId, true)).toBe(false);
    expect(await notesForArtist(workspaceId, trackId)).toMatchObject([{ comment: "Great drop." }]);
  });

  it("can be taken back after the stay, and by a blocked listener", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const [mara, jo] = [await createListener(), await createListener()];
    for (const userId of [mara, jo]) {
      await contact(userId, entryId, true);
      await writeToArtist({ userId, entryId, comment: "Great drop." });
    }
    await takeOutOfPool(workspaceId, trackId);
    const admin = await createArtist();
    await blockFromPool({ userId: jo, adminUserId: admin.userId, reason: "Adverts." });
    // Nobody reads a blocked listener, and lifting the block brings the words back.
    expect(await notesForArtist(workspaceId, trackId)).toHaveLength(1);
    expect(await shownToArtists(jo)).toEqual([
      { entryId, track: "Night Drive", contact: true, comment: "Great drop." },
    ]);
    for (const userId of [mara, jo]) {
      expect(await contact(userId, entryId, false)).toBe(true);
      expect(await writeToArtist({ userId, entryId, comment: null })).toBe("saved");
      expect(await shownToArtists(userId)).toEqual([]);
    }
    expect(await db().select().from(poolReaction)).toEqual([]);
  });

  it("does not come from the artist", async () => {
    const { userId, entryId } = await inThePool();
    await saveListenerProfile(userId, { publicName: "Nova", role: "dj", genres: ["techno"] });
    expect(await writeToArtist({ userId, entryId, comment: "Me." })).toBe("gone");
    expect(await contact(userId, entryId, true)).toBe(false);
  });
});

describe("a reported comment", () => {
  it("reaches the admin once, and stays apart from reported tracks", async () => {
    const { workspaceId, trackId, entryId, userId, mara, report } = await commented();
    expect(await report()).toMatchObject({
      ok: true,
      track: "Night Drive",
      reporter: await personOf(userId),
    });
    expect(await report()).toEqual({ ok: false, code: "already" });
    expect(await notesForArtist(workspaceId, trackId)).toMatchObject([{ reported: true }]);

    // The words that were reported, also when the listener changes them.
    await writeToArtist({ userId: mara, entryId, comment: "Something nice." });
    expect(await listReportedComments({ waiting: true, page: 1 })).toMatchObject({
      hasMore: false,
      comments: [
        {
          track: "Night Drive",
          ...REPORT,
          comment: "Buy my sample pack.",
          writer: { userId: mara, email: (await personOf(mara)).address },
          decision: null,
        },
      ],
    });
    expect((await listReportedComments({ waiting: false, page: 1 })).comments).toEqual([]);

    expect((await listReportedTracks({ waiting: true, page: 1 })).tracks).toEqual([]);
    expect(await openReportsOf(userId, [entryId])).toEqual(new Set());
    await saveListenerProfile(userId, { publicName: "Nova", role: "dj", genres: ["techno"] });
    expect((await listenerData(userId))?.reports).toMatchObject([{ about: "comment" }]);
    // A comment is no reason to hear the music.
    expect((await streamForAdmin(trackId, null)).status).toBe(404);
    // The same listener may report the track itself.
    expect(await reportTrack({ userId: mara, entryId, ...REPORT })).toMatchObject({ ok: true });
  });

  it("can only be reported by the artist who got it, and not without end", async () => {
    const { workspaceId, userId, entryId, noteId, mara, report } = await commented();
    const other = await createArtist();
    expect(await reportComment({ ...other, noteId, ...REPORT })).toEqual({
      ok: false,
      code: "gone",
    });
    await db()
      .insert(poolReport)
      .values(
        Array.from({ length: REPORTS_A_DAY }, () => ({
          workspaceId,
          entryId,
          reporterUserId: userId,
          reason: "other" as const,
          decidedAt: new Date(),
          decision: "kept" as const,
        })),
      );
    expect(await report()).toEqual({ ok: false, code: "too_many" });
    await writeToArtist({ userId: mara, entryId, comment: null });
    expect(await report()).toEqual({ ok: false, code: "gone" });
  });

  it("is deleted once, and the listener cannot write another one there", async () => {
    const { workspaceId, trackId, entryId, userId, mara, report } = await commented();
    await reactInPool({ userId: mara, entryId, reaction: "like", on: true });
    await report();
    const id = (await listReportedComments({ waiting: true, page: 1 })).comments[0]!.id;
    const admin = await createArtist();
    const decide = () =>
      decideAboutComment({
        reportId: id,
        adminUserId: admin.userId,
        deleteBecause: "It is an advert.",
      });
    // Two admins at once: one decides, and everybody is told one time.
    const answers = await Promise.all([decide(), decide()]);
    expect(answers.filter(Boolean)).toEqual([
      { track: "Night Drive", writer: await personOf(mara), reporter: await personOf(userId) },
    ]);
    expect(await notesForArtist(workspaceId, trackId)).toEqual([]);
    expect(await poolResults(workspaceId, trackId)).toMatchObject({ likes: 1 });
    expect(await writeToArtist({ userId: mara, entryId, comment: "Again." })).toBe("removed");
    // Emptying the field does not lift it.
    await writeToArtist({ userId: mara, entryId, comment: null });
    await reactInPool({ userId: mara, entryId, reaction: "like", on: false });
    expect(await writeToArtist({ userId: mara, entryId, comment: "Again." })).toBe("removed");
    expect((await marksOf(mara, [entryId])).get(entryId)).toMatchObject({ commentRemoved: true });
    expect(
      await db().select().from(adminAuditEvent).where(eq(adminAuditEvent.targetId, mara)),
    ).toMatchObject([{ action: "pool_comment_deleted", note: "It is an advert." }]);
    expect((await listReportedComments({ waiting: false, page: 1 })).comments).toMatchObject([
      { id, decision: "taken_out" },
    ]);

    // They read about the track, and see nothing of it in their settings.
    expect(await shownToArtists(mara)).toEqual([]);

    // Another track is not touched.
    const next = await inThePool();
    expect(await writeToArtist({ userId: mara, entryId: next.entryId, comment: "Hi." })).toBe(
      "saved",
    );
  });

  it("keeps the listener from writing again, also when they emptied the field first", async () => {
    const { workspaceId, trackId, entryId, mara, report } = await commented();
    await report();
    const now = async () =>
      (await listReportedComments({ waiting: true, page: 1 })).comments[0]!.now;
    await writeToArtist({ userId: mara, entryId, comment: "Great drop." });
    expect(await now()).toBe("Great drop.");
    await writeToArtist({ userId: mara, entryId, comment: null });
    expect(await now()).toBeNull();
    const { comments } = await listReportedComments({ waiting: true, page: 1 });
    expect(
      await decideAboutComment({
        reportId: comments[0]!.id,
        adminUserId: (await createArtist()).userId,
        deleteBecause: "It is an advert.",
      }),
    ).toMatchObject({ writer: await personOf(mara) });
    expect(await writeToArtist({ userId: mara, entryId, comment: "Again." })).toBe("removed");
    expect(await notesForArtist(workspaceId, trackId)).toEqual([]);
  });

  it("does not stand in the way of a listener who leaves, or of a decision", async () => {
    const admin = await createArtist();
    for (let round = 0; round < 8; round += 1) {
      const { entryId, mara, report } = await commented();
      await Promise.all([report(), leavePool({ userId: mara, signedInAt: new Date() })]);
      const [left] = await db().select().from(poolReport).where(eq(poolReport.entryId, entryId));
      // Reported before they left, or not at all; their words are gone in both.
      expect(left?.comment ?? null).toBeNull();

      const next = await commented();
      await next.report();
      const [open] = await db()
        .select()
        .from(poolReport)
        .where(eq(poolReport.entryId, next.entryId));
      const [again, decided] = await Promise.all([
        next.report(),
        decideAboutComment({
          reportId: open!.id,
          adminUserId: admin.userId,
          deleteBecause: "It is an advert.",
        }),
      ]);
      expect(again).toMatchObject({ ok: false });
      expect(decided).not.toBeNull();
    }
  });

  it("can stay, and nobody but the reporter is told", async () => {
    const { workspaceId, trackId, userId, report } = await commented();
    await report();
    const { comments } = await listReportedComments({ waiting: true, page: 1 });
    expect(
      await decideAboutComment({
        reportId: comments[0]!.id,
        adminUserId: (await createArtist()).userId,
        deleteBecause: null,
      }),
    ).toEqual({ track: "Night Drive", writer: null, reporter: await personOf(userId) });
    expect(await notesForArtist(workspaceId, trackId)).toMatchObject([
      { comment: "Buy my sample pack.", reported: false },
    ]);
  });

  it("goes with a listener who leaves, and so do their words", async () => {
    const { workspaceId, trackId, entryId, mara, report } = await commented();
    await contact(mara, entryId, true);
    await report();
    expect((await listenerData(mara))?.pressed).toMatchObject([
      { comment: "Buy my sample pack.", letArtistContactMeAt: expect.any(Date) },
    ]);
    await leavePool({ userId: mara, signedInAt: new Date() });
    expect(await notesForArtist(workspaceId, trackId)).toEqual([]);
    const { comments } = await listReportedComments({ waiting: true, page: 1 });
    expect(comments).toMatchObject([{ comment: null, writer: null }]);
    // The report can still be closed.
    expect(
      await decideAboutComment({
        reportId: comments[0]!.id,
        adminUserId: (await createArtist()).userId,
        deleteBecause: "It is an advert.",
      }),
    ).toMatchObject({ writer: null, track: "Night Drive" });
  });
});
