import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  askForTrack,
  createArtist,
  createRegular,
  createUploaded,
  inTheFeed,
} from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { adminAuditEvent, poolEntry, poolReport, track, user } from "@/server/db/schema";
import { REPORTS_A_DAY } from "@/server/domain/pool-reports";
import { listAuditEvents } from "@/server/repositories/admin-users";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { getPoolStanding, putInPool, takeOutOfPool } from "./pool";
import {
  blockFromPool,
  keepInPool,
  listReportedTracks,
  openReportsOf,
  putBackInPool,
  removeFromPool,
  reportTrack,
  streamForAdmin,
  unblockFromPool,
} from "./pool-reports";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool() {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  expect(await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 })).toEqual({
    ok: true,
  });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}

const emailOf = async (userId: string) => {
  const [row] = await db().select({ email: user.email }).from(user).where(eq(user.id, userId));
  return row!.email;
};
const report = (userId: string, entryId: string) =>
  reportTrack({ userId, entryId, reason: "not_theirs", words: "This is by Lena Hart." });
const waiting = async () => (await listReportedTracks({ waiting: true, page: 1 })).tracks;
const logged = async (targetId: string) =>
  (await db().select().from(adminAuditEvent).where(eq(adminAuditEvent.targetId, targetId))).map(
    (event) => event.action,
  );
const canHear = async (entryId: string, userId: string) => {
  const response = await askForTrack({ entryId, userId });
  await response.body?.cancel();
  return response.ok;
};

describe("a report", () => {
  it("reaches the admin once per listener, with who the artist is", async () => {
    const { trackId, entryId, userId: artistId } = await inThePool();
    const [mara, jo] = [await createRegular(), await createRegular()];
    expect(await report(mara, entryId)).toMatchObject({
      ok: true,
      track: "Night Drive",
      reporter: { address: await emailOf(mara) },
    });
    expect(await report(mara, entryId)).toEqual({ ok: false, code: "already" });
    expect(await report(jo, entryId)).toMatchObject({ ok: true });
    expect(await openReportsOf(mara, [entryId])).toEqual(new Set([entryId]));

    const [found, ...others] = await waiting();
    expect(others).toEqual([]);
    expect(found).toMatchObject({
      trackId,
      title: "Night Drive",
      artist: "Nova Lights",
      owner: { userId: artistId },
      state: "in",
      hasAudio: true,
      openReports: 2,
    });
    expect(found!.reports).toHaveLength(2);
    expect(await listenerData(mara)).toMatchObject({
      reports: [{ track: "Night Drive", reason: "not_theirs", decision: null }],
    });
  });

  it("needs a track the listener can hear, and stops after many in a day", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createRegular();
    await db()
      .insert(poolReport)
      .values(
        Array.from({ length: REPORTS_A_DAY }, () => ({
          workspaceId,
          entryId,
          reporterUserId: mara,
          reason: "misleading" as const,
          decision: "kept" as const,
          decidedAt: new Date(),
        })),
      );
    expect(await report(mara, entryId)).toEqual({ ok: false, code: "too_many" });
    await takeOutOfPool(workspaceId, trackId);
    expect(await report(await createRegular(), entryId)).toEqual({ ok: false, code: "gone" });
  });

  it("stays without a name when the reporter leaves", async () => {
    const { entryId } = await inThePool();
    const mara = await createRegular();
    await report(mara, entryId);
    await leavePool({ userId: mara, signedInAt: new Date() });
    // An artist's account stays, and still loses its name here.
    const artist = await createArtist();
    await saveListenerProfile(artist.userId, { publicName: "Jo", role: "dj", genres: [] });
    await report(artist.userId, entryId);
    await leavePool({ userId: artist.userId, signedInAt: new Date() });
    expect((await waiting())[0]!.reports.map((one) => one.reporterEmail)).toEqual([null, null]);
  });
});

describe("the rule about AI music", () => {
  const soundsLikeAi = (userId: string, entryId: string) =>
    reportTrack({ userId, entryId, reason: "made_by_ai" });

  it("takes nothing out by itself, however many people report it", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const people = [await createRegular(), await createRegular(), await createRegular()];
    for (const person of people) {
      expect(await soundsLikeAi(person, entryId)).toMatchObject({ ok: true });
    }
    expect(await canHear(entryId, people[0]!)).toBe(true);
    expect(await getPoolStanding(workspaceId, trackId)).toMatchObject({ state: "in" });
    expect(await waiting()).toMatchObject([
      { trackId, state: "in", openReports: 3, agreedToAiRule: true },
    ]);
  });

  it("leaves a track in that came before the rule, and tells the admin", async () => {
    const { entryId } = await inThePool();
    await db().update(poolEntry).set({ statementVersion: 1 }).where(eq(poolEntry.id, entryId));
    const mara = await createRegular();
    await soundsLikeAi(mara, entryId);
    expect(await canHear(entryId, mara)).toBe(true);
    expect(await waiting()).toMatchObject([{ state: "in", agreedToAiRule: false }]);
  });
});

describe("an admin's decision", () => {
  it("takes a track out for everybody, and only an admin brings it back", async () => {
    const { workspaceId, userId, trackId, entryId } = await inThePool();
    const [mara, admin] = [await createRegular(), (await createArtist()).userId];
    await report(mara, entryId);
    const remove = () =>
      removeFromPool({ trackId, adminUserId: admin, reason: "This is Lena Hart's music." });
    const [first, second] = await Promise.all([remove(), remove()]);
    // Two admins at once: the artist and the reporter are told one time.
    expect([first!.changed, second!.changed].toSorted()).toEqual([false, true]);
    expect([...first!.owners, ...second!.owners].map((one) => one.address)).toEqual([
      await emailOf(userId),
    ]);
    expect([...first!.reporters, ...second!.reporters].map((one) => one.address)).toEqual([
      await emailOf(mara),
    ]);

    expect(await canHear(entryId, mara)).toBe(false);
    expect(await inTheFeed()).toEqual([]);
    expect(await waiting()).toEqual([]);
    expect((await listReportedTracks({ waiting: false, page: 1 })).tracks).toMatchObject([
      { state: "removed", reports: [{ decision: "taken_out" }] },
    ]);
    expect(await getPoolStanding(workspaceId, trackId)).toMatchObject({
      problem: "removed",
      reason: "This is Lena Hart's music.",
    });
    expect(await putInPool({ workspaceId, userId, trackId, genres: ["techno"], days: 7 })).toEqual({
      ok: false,
      code: "removed",
    });

    expect(await putBackInPool({ trackId, adminUserId: admin })).toMatchObject({
      changed: true,
      isIn: true,
    });
    expect(await putBackInPool({ trackId, adminUserId: admin })).toMatchObject({
      changed: false,
      owners: [],
    });
    expect(await canHear(entryId, mara)).toBe(true);
    expect(await logged(trackId)).toEqual(["pool_track_taken_out", "pool_track_put_back"]);
    const { rows } = await listAuditEvents({ targetId: trackId, page: 1 });
    expect(rows.map((row) => row.trackTitle)).toEqual(["Night Drive", "Night Drive"]);
  });

  it("does not bring a track back that the artist wants out", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const [mara, admin] = [await createRegular(), (await createArtist()).userId];
    await removeFromPool({ trackId, adminUserId: admin, reason: "Not theirs." });
    expect(await getPoolStanding(workspaceId, trackId)).toMatchObject({
      returnsUntil: expect.any(Date),
    });
    await takeOutOfPool(workspaceId, trackId);
    expect(await getPoolStanding(workspaceId, trackId)).toMatchObject({
      problem: "removed",
      returnsUntil: null,
    });
    expect(await putBackInPool({ trackId, adminUserId: admin })).toMatchObject({
      changed: true,
      isIn: false,
    });
    expect(await canHear(entryId, mara)).toBe(false);
  });

  it("is not followed by a report nobody would answer", async () => {
    const { trackId, entryId } = await inThePool();
    const mara = await createRegular();
    let late: Promise<unknown> | undefined;
    await db().transaction(async (tx) => {
      await tx
        .update(poolEntry)
        .set({ removedAt: new Date(), removedReason: "Not theirs." })
        .where(eq(poolEntry.trackId, trackId));
      // The report starts while the admin's decision is still being saved.
      late = report(mara, entryId);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await late).toEqual({ ok: false, code: "gone" });
    expect(await waiting()).toEqual([]);
  });

  it("names the title that was reported, not a later one", async () => {
    const { trackId, entryId } = await inThePool();
    const [mara, admin] = [await createRegular(), (await createArtist()).userId];
    await report(mara, entryId);
    await db().update(track).set({ title: "Secret EP" }).where(eq(track.id, trackId));
    const done = await keepInPool({ trackId, adminUserId: admin });
    expect(done!.reporters.map((one) => one.track)).toEqual(["Night Drive"]);
  });

  it("can leave the track where it is", async () => {
    const { trackId, entryId } = await inThePool();
    const [mara, admin] = [await createRegular(), (await createArtist()).userId];
    await report(mara, entryId);
    expect(await keepInPool({ trackId, adminUserId: admin })).toMatchObject({
      changed: true,
      owners: [],
      reporters: [{ address: await emailOf(mara) }],
    });
    expect(await keepInPool({ trackId, adminUserId: admin })).toMatchObject({ reporters: [] });
    expect(await canHear(entryId, mara)).toBe(true);
    expect(await logged(trackId)).toEqual(["pool_reports_closed"]);
    // Something new may come up later.
    expect(await report(mara, entryId)).toMatchObject({ ok: true });
  });

  it("counts for the stay that runs now, also when the report was about an older one", async () => {
    const { workspaceId, userId, trackId, entryId } = await inThePool();
    const [mara, admin] = [await createRegular(), (await createArtist()).userId];
    await report(mara, entryId);
    const longAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    await db()
      .update(poolEntry)
      .set({ startsAt: longAgo(60), endsAt: longAgo(46) })
      .where(eq(poolEntry.id, entryId));
    await putInPool({ workspaceId, userId, trackId, genres: ["techno"], days: 14 });
    expect(await waiting()).toMatchObject([{ state: "in", openReports: 1 }]);
    const done = await removeFromPool({ trackId, adminUserId: admin, reason: "Not theirs." });
    expect(done!.reporters).toHaveLength(1);
    expect(await inTheFeed()).toEqual([]);
  });

  it("lets the admin hear reported tracks only", async () => {
    const { trackId, entryId } = await inThePool();
    expect((await streamForAdmin(trackId, null)).status).toBe(404);
    await report(await createRegular(), entryId);
    const response = await streamForAdmin(trackId, null);
    expect(response.status).toBe(200);
    await response.body?.cancel();
  });
});

it("blocks an account from the pool, and from nothing else", async () => {
  const { workspaceId, userId, trackId, entryId } = await inThePool();
  const [mara, admin] = [await createRegular(), (await createArtist()).userId];
  const block = () => blockFromPool({ userId, adminUserId: admin, reason: "Again and again." });
  expect(await block()).toEqual({ address: await emailOf(userId), name: "Nova Lights" });
  expect(await block()).toBeNull();
  expect(await canHear(entryId, mara)).toBe(false);
  expect(await getPoolStanding(workspaceId, trackId)).toMatchObject({
    problem: "blocked",
    reason: "Again and again.",
  });
  const other = await createUploaded(workspaceId, "Other");
  expect(
    await putInPool({ workspaceId, userId, trackId: other, genres: ["house"], days: 7 }),
  ).toEqual({ ok: false, code: "blocked" });

  await unblockFromPool({ userId, adminUserId: admin });
  await unblockFromPool({ userId, adminUserId: admin });
  expect(await canHear(entryId, mara)).toBe(true);
  expect(await logged(userId)).toEqual(["pool_blocked", "pool_unblocked"]);
});

it("cuts the sound a blocked listener is hearing, and lets a blocked member put nothing in", async () => {
  const artist = await createArtist();
  const long = await createUploaded(artist.workspaceId, "Long", Buffer.alloc(4_000_000, 7));
  await putInPool({ ...artist, trackId: long, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, long));
  const [mara, admin] = [await createRegular(), (await createArtist()).userId];
  const response = await askForTrack({ entryId: entry!.id, userId: mara });
  const reader = response.body!.getReader();
  expect((await reader.read()).done).toBe(false);
  await blockFromPool({ userId: mara, adminUserId: admin, reason: "Spam." });
  await new Promise((resolve) => setTimeout(resolve, 2_100));
  await expect(reader.read()).rejects.toThrow("no longer allowed");

  const other = await createUploaded(artist.workspaceId, "Other");
  expect(
    await putInPool({ ...artist, userId: mara, trackId: other, genres: ["house"], days: 7 }),
  ).toEqual({ ok: false, code: "blocked" });
});
