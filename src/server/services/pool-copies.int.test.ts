import { randomUUID } from "node:crypto";
import { readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  POOL_FILE,
  createArtist,
  createListener,
  createRegular,
  createUploaded,
  inTheFeed,
} from "@tests/integration/pool";
import { quietMp3 } from "@tests/support/quiet-mp3";
import { ProgramError } from "@/server/audio/programs";
import type { StreamEncoder } from "@/server/audio/stream-encoder";
import { db } from "@/server/db/client";
import { poolCopy, poolEntry, poolListen, track, trackAudio } from "@/server/db/schema";
import { uploadVersion } from "@/server/domain/pool-full-track";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { putInPool, takeOutOfPool } from "./pool";
import { tendPoolCopies } from "./pool-copies";
import { forgetFailedPoolFiles } from "./pool-files";
import { streamPoolAudio } from "./pool-sound";
import { removeTrackAudio, uploadTrackAudio } from "./track-audio";

const uploads = process.env.UPLOADS_DIR ?? "";
const LIGHT = "a lighter copy";

/** Stands in for the programs, and keeps what it was asked for. */
function fakeEncoder(): StreamEncoder & { jobs: { file: string; format: string }[] } {
  const jobs: { file: string; format: string }[] = [];
  return {
    jobs,
    formats: ["wav", "flac", "aiff"],
    async encode({ input, format, output }) {
      jobs.push({ file: path.basename(input), format });
      await writeFile(output, LIGHT);
      return null;
    },
  };
}
const failing = (error: Error): StreamEncoder => ({
  formats: ["wav"],
  encode: () => Promise.reject(error),
});
const tend = (encoder: StreamEncoder | null = fakeEncoder()) => tendPoolCopies({ encoder });
const NOTHING = { made: 0, failed: 0, removed: 0 };

async function inPool(mp3?: Buffer) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  if (mp3) {
    const [row] = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    await writeFile(path.join(uploads, row!.storageKey), mp3);
    await rm(path.join(uploads, row!.streamKey!));
    await db()
      .update(trackAudio)
      .set({ contentType: "audio/mpeg", streamKey: null, streamSizeBytes: null })
      .where(eq(trackAudio.trackId, trackId));
  }
  expect(await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 })).toEqual({
    ok: true,
  });
  const listener = await createRegular();
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  const entryId = entry!.id;
  /** What a page that opens now is told to ask for. */
  const version = async () =>
    (await inTheFeed()).find((one) => one.entryId === entryId)!.fullVersion;
  const ask = (asked: string, range: string | null = null, userId = listener) =>
    streamPoolAudio({ entryId, userId, part: "full", version: asked, range });
  const hear = async (asked: string, range: string | null = null) => {
    const response = await ask(asked, range);
    return response.ok ? response.text() : response.status;
  };
  return { ...artist, trackId, entryId, listener, version, ask, hear };
}
const filesOf = async (workspaceId: string) =>
  (await readdir(path.join(uploads, workspaceId))).length;

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(uploads, { recursive: true, force: true }));

describe("the copy that the pool plays", () => {
  it("is made once from the upload, and played from then on", async () => {
    const { version, hear, workspaceId, trackId } = await inPool();
    const stored = await workspaceUploadBytes(workspaceId);
    expect(await tend(null)).toEqual(NOTHING);
    expect(await hear(await version())).toBe(POOL_FILE.toString());
    const encoder = fakeEncoder();
    expect(await tend(encoder)).toEqual({ ...NOTHING, made: 1 });
    expect(await tend(encoder)).toEqual(NOTHING);
    const [audio] = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    expect(encoder.jobs).toEqual([{ file: path.basename(audio!.storageKey), format: "wav" }]);
    expect(await hear(await version())).toBe(LIGHT);
    // The upload, the copy of listening pages, and this one, which costs the artist no room.
    expect(await filesOf(workspaceId)).toBe(3);
    expect(await workspaceUploadBytes(workspaceId)).toBe(stored);
  });

  it("is made from the FLAC that an upload is kept as", async () => {
    const { trackId } = await inPool();
    const now = new Date();
    const [row] = await db()
      .update(trackAudio)
      .set({ packedAt: now, packedSizeBytes: 10, originalRemovedAt: now })
      .where(eq(trackAudio.trackId, trackId))
      .returning({ key: trackAudio.storageKey });
    const flac = row!.key.replace(".wav", ".flac");
    await writeFile(path.join(uploads, flac), "packed");
    const encoder = fakeEncoder();
    await tend(encoder);
    expect(encoder.jobs).toEqual([{ file: path.basename(flac), format: "flac" }]);
  });

  it("is made of an MP3 only when that is heavier", async () => {
    const light = await inPool(quietMp3(20));
    const encoder = fakeEncoder();
    expect(await tend(encoder)).toEqual(NOTHING);
    expect(encoder.jobs).toEqual([]);
    // It is not looked at again every minute.
    expect(await db().select().from(poolCopy)).toMatchObject([{ storageKey: null }]);
    expect(await light.hear(await light.version())).toBe(quietMp3(20).toString());

    const heavy = quietMp3(20);
    // 320 kbit/s: frames of 1044 bytes.
    const frames = Buffer.alloc(200 * 1044);
    for (let at = 0; at < frames.length; at += 1044) heavy.copy(frames, at, 0, 4);
    for (let at = 2; at < frames.length; at += 1044) frames[at] = 0xe0;
    await inPool(frames);
    expect(await tend(encoder)).toEqual({ ...NOTHING, made: 1 });
    expect(encoder.jobs).toMatchObject([{ format: "mp3" }]);
  });

  it("is heard under the same rules, and counted as the full track", async () => {
    const { version, ask, entryId, workspaceId, trackId } = await inPool();
    await tend();
    const copy = await version();
    expect((await ask(copy, null, await createListener())).status).toBe(429);
    const listener = await createRegular();
    expect(await (await ask(copy, "bytes=2-8", listener)).text()).toBe(LIGHT.slice(2, 9));
    const bytes = async () => {
      const rows = await db().select().from(poolListen).where(eq(poolListen.userId, listener));
      return rows.map(({ bytesServed, fullBytes }) => [bytesServed, fullBytes]);
    };
    await expect.poll(bytes).toEqual([[7, 7]]);
    // No version of one part opens the other.
    const asShort = {
      entryId,
      userId: listener,
      part: "short",
      version: copy,
      range: null,
    } as const;
    expect((await streamPoolAudio(asShort)).status).toBe(404);
    await takeOutOfPool(workspaceId, trackId);
    expect((await ask(copy, null, listener)).status).toBe(404);
  });
});

describe("a listener in the middle of a track", () => {
  it("gets the rest out of the same file when the copy becomes ready", async () => {
    const { version, hear } = await inPool();
    const before = await version();
    expect(await hear(before, "bytes=0-9")).toBe(POOL_FILE.subarray(0, 10).toString());
    await tend();
    expect(await version()).not.toBe(before);
    expect(await hear(before, "bytes=10-")).toBe(POOL_FILE.subarray(10).toString());
  });

  it("has to ask for the track again once a page is older than the longest track", async () => {
    const { version, hear, entryId } = await inPool();
    const before = await version();
    await tend();
    const age = (hours: number) =>
      db()
        .update(poolCopy)
        .set({ createdAt: sql`now() - make_interval(hours => ${hours})` })
        .where(eq(poolCopy.entryId, entryId));
    await age(2);
    expect(await hear(before)).toBe(POOL_FILE.toString());
    await age(4);
    expect(await hear(before)).toBe(404);
    expect(await hear(await version())).toBe(LIGHT);
  });

  it("never gets the rest out of another file when the copy goes", async () => {
    const { version, hear } = await inPool();
    await tend();
    const copy = await version();
    const [row] = await db().select().from(poolCopy);
    await rm(path.join(uploads, row!.storageKey!));
    expect(await hear(copy, "bytes=3-")).toBe(404);
    // The worker starts again, and until it made another one the track plays as without it.
    expect(await forgetFailedPoolFiles()).toBe(1);
    expect(await hear(copy, "bytes=3-")).toBe(404);
    expect(await hear(await version())).toBe(POOL_FILE.toString());
    expect((await tend()).made).toBe(1);
    expect(await version()).not.toBe(copy);
    expect(await hear(copy)).toBe(404);
  });

  it("never gets the rest of an old upload out of a new one", async () => {
    const { version, hear, workspaceId, trackId } = await inPool();
    const before = await version();
    await tend();
    const copy = await version();
    const body = new Blob([new Uint8Array(Buffer.concat([Buffer.from("ID3"), POOL_FILE]))]);
    const upload = { fileName: "new.mp3", body: body.stream() };
    expect(await uploadTrackAudio(workspaceId, trackId, upload)).toMatchObject({ ok: true });
    // All of the old files went with it, at once.
    expect(await filesOf(workspaceId)).toBe(1);
    expect([await hear(before), await hear(copy)]).toEqual([404, 404]);
    expect(await hear(await version())).toContain("made-up bytes");
  });
});

describe("no copy stays behind", () => {
  it("when the stay ends, however it ends", async () => {
    const ends = [
      (it: Awaited<ReturnType<typeof inPool>>) => takeOutOfPool(it.workspaceId, it.trackId),
      (it: Awaited<ReturnType<typeof inPool>>) =>
        db()
          .update(poolEntry)
          .set({ startsAt: sql`now() - interval '2 days'`, endsAt: sql`now() - interval '1 day'` })
          .where(eq(poolEntry.id, it.entryId)),
      (it: Awaited<ReturnType<typeof inPool>>) =>
        db()
          .update(poolEntry)
          .set({ removedAt: new Date(), removedReason: "Somebody else's track" })
          .where(eq(poolEntry.id, it.entryId)),
    ];
    for (const end of ends) {
      const stay = await inPool();
      await tend();
      expect(await filesOf(stay.workspaceId)).toBe(3);
      await end(stay);
      expect(await tend()).toEqual({ ...NOTHING, removed: 1 });
      expect(await filesOf(stay.workspaceId)).toBe(2);
    }
  });

  it("when the audio is removed, or the track leaves while the copy is made", async () => {
    const removed = await inPool();
    await tend();
    expect(await removeTrackAudio(removed.workspaceId, removed.trackId)).toEqual({ ok: true });
    expect(await filesOf(removed.workspaceId)).toBe(0);

    const left = await inPool();
    const encoder = fakeEncoder();
    await tend({
      ...encoder,
      async encode(job) {
        await takeOutOfPool(left.workspaceId, left.trackId);
        return encoder.encode(job);
      },
    });
    expect(await db().select().from(poolCopy)).toEqual([]);
    expect(await filesOf(left.workspaceId)).toBe(2);
  });
});

describe("a copy that cannot be made", () => {
  it("leaves the track as it is, and is tried again after a restart", async () => {
    const { version, hear, workspaceId } = await inPool();
    expect(await tend(failing(new ProgramError("failed")))).toEqual({ ...NOTHING, failed: 1 });
    expect(await tend()).toEqual(NOTHING);
    expect(await hear(await version())).toBe(POOL_FILE.toString());
    expect(await filesOf(workspaceId)).toBe(2);
    expect(await forgetFailedPoolFiles()).toBe(1);
    expect((await tend()).made).toBe(1);
  });

  it("is tried again at the next run when something else than the programs failed", async () => {
    const { workspaceId } = await inPool();
    expect(await tend(failing(new Error("the disk was away")))).toEqual(NOTHING);
    expect(await db().select().from(poolCopy)).toEqual([]);
    expect(await filesOf(workspaceId)).toBe(2);
  });

  it("does not hold up the others when its upload is gone from the disk", async () => {
    const lost = await inPool();
    const [audio] = await db()
      .select()
      .from(trackAudio)
      .where(eq(trackAudio.trackId, lost.trackId));
    await rm(path.join(uploads, audio!.storageKey));
    await inPool();
    expect(await tend()).toEqual({ ...NOTHING, made: 1, failed: 1 });
  });

  it("is not tried for a track that nobody can hear", async () => {
    const { trackId } = await inPool();
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, trackId));
    const silent = await inPool();
    await db()
      .update(trackAudio)
      .set({ streamKey: null, streamSizeBytes: null })
      .where(eq(trackAudio.trackId, silent.trackId));
    expect(await tend()).toEqual(NOTHING);
  });
});

it("answers nothing for a version that never was", async () => {
  const { hear } = await inPool();
  await tend();
  for (const version of [randomUUID(), uploadVersion(randomUUID()), "cut-0-00000000"]) {
    expect(await hear(version)).toBe(404);
  }
});
