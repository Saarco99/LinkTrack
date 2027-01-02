import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, count, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener } from "@tests/integration/pool";
import {
  createPrivatePool,
  GETS_NOTHING,
  joinPool,
  type PrivatePoolMade,
} from "@tests/integration/private-pools";
import { createFakeMarkingTool, type FakeMarkingTool } from "@tests/support/fake-marking";
import { db } from "@/server/db/client";
import {
  downloadMark,
  poolChat,
  poolChatBlock,
  poolDownload,
  poolEntry,
  privatePoolDownload,
  privatePoolTrack,
  workspace,
} from "@/server/db/schema";
import { DOWNLOADS_A_DAY, type PoolDownloadFile } from "@/server/domain/pool-download";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import { leakFiles } from "@/server/storage/leak-files";
import { checkLeakedFile } from "./leak-checks";
import { leavePool, listenerData } from "./listeners";
import { sendPoolDownload } from "./pool-downloads";
import {
  deleteOldPrivateDownloads,
  downloadersOfPrivateTrack,
  sendPrivateDownload,
  setPrivateDownloads,
  startPrivateDownload,
  whyNoPrivateDownload,
} from "./private-pool-downloads";
import { privatePoolTracks, takeTrackOut } from "./private-pool-tracks";
import { leavePrivatePool } from "./private-pools";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode, PLANS_ENABLED: true }) };
});

let tool: FakeMarkingTool;
beforeEach(() => {
  setting.mode = "open";
  tool = createFakeMarkingTool();
});
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

/** The MP3 copy, with room for the made-up mark. */
const COPY = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(20_000, 0x55)]);

const allow = (
  { friend, trackId, pool }: PrivatePoolMade,
  downloadFile: PoolDownloadFile | null,
  poolId = pool.id,
) => setPrivateDownloads({ workspaceId: friend.workspaceId, trackId, poolId, downloadFile });

/** A pool whose track may be downloaded there. */
async function createPool(downloadFile: PoolDownloadFile | null = "mp3", file = COPY) {
  const made = await createPrivatePool(file);
  await allow(made, downloadFile);
  return made;
}

const offer = async (userId: string, { pool, id }: PrivatePoolMade) =>
  (await privatePoolTracks(userId, pool.id, 1)).tracks.find(({ placeId }) => placeId === id)
    ?.download ?? null;
const start = (userId: string, placeId: string) =>
  startPrivateDownload({ userId, placeId }, { tool });
async function addressFor(userId: string, placeId: string): Promise<string> {
  const started = await start(userId, placeId);
  if (!started.ok) throw new Error(`no download: ${started.reason}`);
  return started.location;
}
function askFor(location: string, userId: string, placeId: string) {
  const query = new URL(location, "http://localhost").searchParams;
  const [expires, signature] = [query.get("expires"), query.get("signature")];
  return sendPrivateDownload({ userId, placeId, expires, signature, range: null }, { tool });
}
/** What the address gives this person; null when it gives nothing. */
async function fileAt(location: string, userId: string, placeId: string) {
  const response = await askFor(location, userId, placeId);
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
}
const downloadsOf = async (userId: string) => {
  const [row] = await db()
    .select({ value: count() })
    .from(privatePoolDownload)
    .where(eq(privatePoolDownload.userId, userId));
  return row!.value;
};

describe("no file, no address and no reason for anybody when", () => {
  for (const [why, prepare] of Object.entries(GETS_NOTHING)) {
    it(why, async () => {
      const made = await createPool();
      // The address is from the moment before, when they still could.
      const before = await addressFor(made.listenerId, made.id);
      const userId = await prepare(made, setting);
      const had = await downloadsOf(userId);
      expect(await start(userId, made.id)).toEqual({ ok: false, reason: "unavailable" });
      expect(await whyNoPrivateDownload(userId, made.id)).toBeNull();
      expect(await fileAt(before, userId, made.id)).toBeNull();
      expect(await downloadsOf(userId)).toBe(had);
    });
  }
});

describe("what the artist decides", () => {
  it("is that people only listen, until they say something else", async () => {
    const made = await createPrivatePool(COPY);
    expect(await offer(made.listenerId, made)).toBeNull();
    expect((await start(made.listenerId, made.id)).ok).toBe(false);
    expect(await whyNoPrivateDownload(made.listenerId, made.id)).toBeNull();
    expect(tool.added).toHaveLength(0);
  });

  it("counts for everybody in that pool, each with a copy of their own", async () => {
    const made = await createPool();
    for (const userId of [made.maker.userId, made.listenerId]) {
      expect(await offer(userId, made)).toMatchObject({ format: "mp3" });
      const file = await fileAt(await addressFor(userId, made.id), userId, made.id);
      expect(file?.length).toBeGreaterThan(1_000);
    }
    expect(new Set(tool.added.map(({ mark }) => mark)).size).toBe(2);
  });

  it("offers nothing to the artist, who has the file", async () => {
    const made = await createPool();
    expect(await offer(made.friend.userId, made)).toBeNull();
    expect((await start(made.friend.userId, made.id)).ok).toBe(false);
  });

  it("is said for one pool and not for another one with the same track", async () => {
    const [made, other] = await Promise.all([createPool(), createPrivatePool(COPY)]);
    await joinPool(other.pool, made.friend.userId);
    await joinPool(other.pool, made.listenerId);
    const [place] = await db()
      .insert(privatePoolTrack)
      .values({
        workspaceId: made.friend.workspaceId,
        trackId: made.trackId,
        poolId: other.pool.id,
        addedBy: made.friend.userId,
        statementVersion: 2,
      })
      .returning({ id: privatePoolTrack.id });
    expect((await start(made.listenerId, place!.id)).ok).toBe(false);
    expect((await start(made.listenerId, made.id)).ok).toBe(true);
  });

  it("can only be said by the workspace of the track", async () => {
    const made = await createPool(null);
    for (const workspaceId of [made.maker.workspaceId, (await createArtist()).workspaceId]) {
      const { trackId, pool } = made;
      const change = { workspaceId, trackId, poolId: pool.id, downloadFile: "mp3" as const };
      expect(await setPrivateDownloads(change)).toBe(false);
    }
    expect(await offer(made.listenerId, made)).toBeNull();
    expect(await allow(made, "mp3", randomUUID())).toBe(false);
  });

  it("stands for a pool that the artist cannot open any more", async () => {
    const made = await createPool();
    setting.mode = "off";
    expect(await allow(made, null)).toBe(true);
    setting.mode = "open";
    expect(await offer(made.listenerId, made)).toBeNull();
  });

  it("is nothing for somebody on either side of a block", async () => {
    const made = await createPool();
    const { listenerId: userId, friend, maker } = made;
    const location = await addressFor(userId, made.id);
    await db().insert(poolChatBlock).values({ workspaceId: friend.workspaceId, userId });
    expect(await offer(userId, made)).toBeNull();
    expect((await start(userId, made.id)).ok).toBe(false);
    expect(await fileAt(location, userId, made.id)).toBeNull();
    // They hear it all the same, and nobody else is touched by it.
    expect((await privatePoolTracks(userId, made.pool.id, 1)).tracks).toHaveLength(1);
    await db().insert(poolChat).values({
      workspaceId: friend.workspaceId,
      listenerUserId: maker.userId,
      listenerBlockedAt: new Date(),
    });
    expect(await offer(maker.userId, made)).toBeNull();
    const other = await createListener();
    await joinPool(made.pool, other);
    expect((await start(other, made.id)).ok).toBe(true);
  });
});

/** Takes the file, and changes something once it is on its way. */
async function readToTheEnd(
  location: string,
  { listenerId, id }: PrivatePoolMade,
  change: () => Promise<unknown>,
) {
  const reader = (await askFor(location, listenerId, id)).body!.getReader();
  expect((await reader.read()).done).toBe(false);
  await change();
  const later = performance.now() + 60_000;
  const clock = vi.spyOn(performance, "now").mockReturnValue(later);
  try {
    while (!(await reader.read()).done);
  } finally {
    clock.mockRestore();
  }
}

describe("the address of a file", () => {
  it("is for the person who pressed and for that place alone", async () => {
    const [made, other] = [await createPool(), await createPool()];
    const { listenerId, maker, id } = made;
    await joinPool(other.pool, listenerId);
    const location = await addressFor(listenerId, id);
    // Both may download it themselves, and the same person may have the other track.
    expect(await fileAt(location, maker.userId, id)).toBeNull();
    expect(await fileAt(location, listenerId, other.id)).toBeNull();
    expect(await fileAt(location, listenerId, id)).not.toBeNull();
  });

  it("is never one of the track pool, nor the other way round", async () => {
    const made = await createPool();
    const { friend, trackId, listenerId } = made;
    const endsAt = new Date(Date.now() + 86_400_000);
    const { workspaceId } = friend;
    const [entry] = await db()
      .insert(poolEntry)
      .values({
        workspaceId,
        trackId,
        title: "Not out yet",
        genres: ["techno"],
        endsAt,
        downloads: "everybody",
      })
      .returning({ id: poolEntry.id });
    const query = new URL(await addressFor(listenerId, made.id), "http://localhost").searchParams;
    const grant = { expires: query.get("expires"), signature: query.get("signature"), range: null };
    for (const entryId of [made.id, entry!.id]) {
      const answer = await sendPoolDownload({ userId: listenerId, entryId, ...grant }, { tool });
      expect(answer.status).toBe(404);
    }
    expect(await start(listenerId, entry!.id)).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("a change of mind halfway", () => {
  it("gives nothing when it comes while the copy is made, and counts nothing", async () => {
    const made = await createPool();
    const add = tool.add;
    tool.add = async (work) => {
      await allow(made, null);
      return add(work);
    };
    expect(await start(made.listenerId, made.id)).toEqual({ ok: false, reason: "unavailable" });
    expect(tool.added).toHaveLength(1);
    expect(await downloadsOf(made.listenerId)).toBe(0);
  });

  it.each<[string, (made: PrivatePoolMade) => Promise<unknown>]>([
    ["the artist allows nobody", (made) => allow(made, null)],
    [
      "the track is taken out",
      ({ maker, pool, id }) => takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id }),
    ],
    [
      "they leave",
      ({ pool, listenerId }) => leavePrivatePool({ userId: listenerId, poolId: pool.id }),
    ],
  ])("ends a file that is on its way when %s", async (_case, change) => {
    const long = Buffer.concat([COPY, Buffer.alloc(3_000_000, 0x55)]);
    const made = await createPool("mp3", long);
    const location = await addressFor(made.listenerId, made.id);
    await expect(readToTheEnd(location, made, () => change(made))).rejects.toThrow();
  });

  it("ends the uploaded file when it is only the MP3 now, and no other way", async () => {
    const long = Buffer.concat([COPY, Buffer.alloc(3_000_000, 0x55)]);
    const made = await createPool("upload", long);
    const location = await addressFor(made.listenerId, made.id);
    const onlyMp3 = () => allow(made, "mp3");
    await expect(readToTheEnd(location, made, onlyMp3)).rejects.toThrow();
    // What they may have is the MP3 now, and it goes on when they may have more.
    await expect(readToTheEnd(location, made, onlyMp3)).resolves.toBeUndefined();
    await expect(readToTheEnd(location, made, () => allow(made, "upload"))).resolves.toBe(
      undefined,
    );
  });
});

describe("the day's number", () => {
  const had = (made: PrivatePoolMade, downloads: number, daysAgo = 0) =>
    db()
      .insert(privatePoolDownload)
      .values(
        Array.from({ length: downloads }, () => ({
          workspaceId: made.friend.workspaceId,
          trackId: made.trackId,
          userId: made.listenerId,
          downloadedAt: sql`now() - make_interval(days => ${daysAgo})`,
        })),
      );

  it("holds with many requests at once, and says when there is more", async () => {
    const made = await createPool();
    await had(made, DOWNLOADS_A_DAY - 1);
    const rounds: boolean[] = [];
    for (let round = 0; round < 2; round += 1) {
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => start(made.listenerId, made.id)),
      );
      rounds.push(...answers.map(({ ok }) => ok));
    }
    expect(rounds.filter(Boolean)).toHaveLength(1);
    const now = new Date("2027-01-04T20:00:00Z");
    expect(await whyNoPrivateDownload(made.listenerId, made.id, now)).toEqual({
      state: "used_up",
      until: new Date("2027-01-05T00:00:00Z"),
    });
  });

  it("counts today only, and not what they got in the track pool", async () => {
    const made = await createPool();
    await had(made, DOWNLOADS_A_DAY, 1);
    expect(await whyNoPrivateDownload(made.listenerId, made.id)).toEqual({ state: "open" });
    expect((await start(made.listenerId, made.id)).ok).toBe(true);
    // Nothing of a private pool is ever in the numbers of the track pool (ADR-0012).
    const [inPool] = await db()
      .select({ value: count() })
      .from(poolDownload)
      .where(eq(poolDownload.userId, made.listenerId));
    expect(inPool?.value).toBe(0);
  });
});

describe("what is kept", () => {
  it("shows the artist who downloaded, and both have it in their data", async () => {
    const made = await createPool();
    const { listenerId, friend, trackId, maker } = made;
    await addressFor(listenerId, made.id);
    await addressFor(listenerId, made.id);
    await addressFor(maker.userId, made.id);
    expect(await downloadersOfPrivateTrack(friend.workspaceId, trackId)).toEqual([
      { name: "Nova", work: "producer", times: 1, lastAt: expect.any(Date) },
      { name: "Mara", work: "dj", times: 2, lastAt: expect.any(Date) },
    ]);
    // Whoever runs the pool does not learn it from there.
    expect(await downloadersOfPrivateTrack(maker.workspaceId, trackId)).toEqual([]);
    const one = { track: "Not out yet", artist: "Nova Lights", downloadedAt: expect.any(Date) };
    expect((await listenerData(listenerId))?.privatePools.downloaded).toEqual([one, one]);
    const artists = await listenerData(friend.userId, friend.workspaceId);
    expect(artists?.downloadedInPrivatePools).toHaveLength(3);
    expect(JSON.stringify(artists)).not.toContain("mara-");
  });

  it("stays with the artist when they leave the pool, without its title for them", async () => {
    const made = await createPool();
    await addressFor(made.listenerId, made.id);
    await leavePrivatePool({ userId: made.listenerId, poolId: made.pool.id });
    expect(await downloadersOfPrivateTrack(made.friend.workspaceId, made.trackId)).toMatchObject([
      { name: "Mara", times: 1 },
    ]);
    expect((await listenerData(made.listenerId))?.privatePools.downloaded).toEqual([
      { downloadedAt: expect.any(Date) },
    ]);
  });

  it("names a marked copy of theirs only as long as they hear the track", async () => {
    const made = await createPool();
    const { listenerId, friend, trackId, pool } = made;
    await addressFor(listenerId, made.id);
    const copies = async () => (await listenerData(listenerId))?.markedCopies;
    expect(await copies()).toEqual([{ track: "Not out yet" }]);
    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    await db()
      .insert(poolEntry)
      .values({
        workspaceId: friend.workspaceId,
        trackId,
        title: "Nobody knows this title yet",
        genres: ["techno"],
        startsAt: new Date(Date.now() + 1000),
        endsAt: new Date(Date.now() + 86_400_000),
      });
    // There is a copy that leads to them, which they have to know. Its title is not theirs any more.
    expect(await copies()).toEqual([{ track: null }]);
  });

  it("goes with the listener side and with the workspace", async () => {
    const made = await createPool();
    await addressFor(made.listenerId, made.id);
    await addressFor(made.maker.userId, made.id);
    await leavePool({ userId: made.listenerId, signedInAt: new Date() });
    expect(await downloadersOfPrivateTrack(made.friend.workspaceId, made.trackId)).toHaveLength(1);
    await db().delete(workspace).where(eq(workspace.id, made.friend.workspaceId));
    expect(await downloadsOf(made.maker.userId)).toBe(0);
  });

  it("goes after a year, and not before", async () => {
    const made = await createPool();
    await addressFor(made.listenerId, made.id);
    await addressFor(made.maker.userId, made.id);
    await db()
      .update(privatePoolDownload)
      .set({ downloadedAt: sql`now() - interval '13 months'` })
      .where(
        and(
          eq(privatePoolDownload.trackId, made.trackId),
          eq(privatePoolDownload.userId, made.listenerId),
        ),
      );
    await deleteOldPrivateDownloads();
    expect(await downloadsOf(made.listenerId)).toBe(0);
    expect(await downloadsOf(made.maker.userId)).toBe(1);
  });

  it("leads from a copy that turned up to the person, in the artist's workspace alone", async () => {
    const made = await createPool();
    const { listenerId, friend, maker } = made;
    const file = await fileAt(await addressFor(listenerId, made.id), listenerId, made.id);
    async function whoseCopy(workspaceId: string) {
      const id = randomUUID();
      const place = leakFiles().path(id);
      await mkdir(path.dirname(place), { recursive: true });
      await writeFile(place, file!);
      return checkLeakedFile(workspaceId, id, { tool });
    }
    expect(await whoseCopy(friend.workspaceId)).toMatchObject({
      matches: [{ trackId: made.trackId, recipientName: "Mara", fromPool: true }],
    });
    expect(await whoseCopy(maker.workspaceId)).toMatchObject({ matches: [] });
    const marks = await db()
      .select({ listener: downloadMark.listenerUserId })
      .from(downloadMark)
      .where(eq(downloadMark.trackId, made.trackId));
    expect(marks).toEqual([{ listener: listenerId }]);
  });
});
