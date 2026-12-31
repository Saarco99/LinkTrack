import { randomUUID } from "node:crypto";
import { readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  POOL_FILE,
  createArtist,
  createRegular,
  createUploaded,
  inTheFeed,
} from "@tests/integration/pool";
import type { ClipEncoder } from "@/server/audio/clip-encoder";
import { ProgramError } from "@/server/audio/programs";
import { db } from "@/server/db/client";
import { poolClip, poolEntry, poolListen, track, trackAudio, workspace } from "@/server/db/schema";
import { LISTENER_BYTES_A_DAY } from "@/server/domain/pool";
import { moveClip, putInPool, takeOutOfPool } from "./pool";
import { streamPoolAudio } from "./pool-sound";
import { tendPoolClips } from "./pool-clips";
import { forgetFailedPoolFiles } from "./pool-files";
import { removeTrackAudio, uploadTrackAudio } from "./track-audio";

const uploads = process.env.UPLOADS_DIR ?? "";

/** Stands in for the programs: the "part" says what it was cut from, and where. */
function fakeEncoder(): ClipEncoder & { inputs: string[] } {
  const inputs: string[] = [];
  return {
    inputs,
    async encode({ input, output, startSeconds, seconds }) {
      inputs.push(path.basename(input));
      await writeFile(output, `part from ${startSeconds} for ${seconds}`);
    },
  };
}
const broken: ClipEncoder = { encode: () => Promise.reject(new ProgramError("failed")) };
const tend = (encoder: ClipEncoder | null = fakeEncoder()) => tendPoolClips({ encoder });

const THREE_MINUTES = 180_000;

async function inPool(
  change: { clipStart?: number; durationMs?: number; highlight?: number } = {},
) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  await db()
    .update(trackAudio)
    .set({ durationMs: change.durationMs ?? THREE_MINUTES })
    .where(eq(trackAudio.trackId, trackId));
  if (change.highlight !== undefined) {
    await db()
      .update(track)
      .set({ highlightSeconds: change.highlight })
      .where(eq(track.id, trackId));
  }
  const { clipStart } = change;
  const put = { ...artist, trackId, genres: ["techno" as const], days: 14, clipStart };
  expect(await putInPool(put)).toEqual({ ok: true });
  const listener = await createRegular();
  const shown = async () => (await inTheFeed())[0]!;
  const { entryId } = await shown();
  const hear = async (version: string, userId = listener) => {
    const what = { entryId, userId, part: "short", version } as const;
    const response = await streamPoolAudio({ ...what, range: null });
    return response.ok ? response.text() : response.status;
  };
  return { ...artist, trackId, entryId, shown, hear };
}
const filesOf = async (workspaceId: string) =>
  (await readdir(path.join(uploads, workspaceId))).length;

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(uploads, { recursive: true, force: true }));

describe("where the short starts", () => {
  it.each([
    ["the artist's choice", { clipStart: 60, highlight: 90 }, 60],
    ["the best moment without one", { highlight: 90 }, 90],
    ["the last start before the end", { clipStart: 175 }, 135],
    ["the beginning of a short track", { clipStart: 20, durationMs: 30_000 }, 0],
  ])("is %s", async (_, change, startSeconds) => {
    const { shown } = await inPool(change);
    const seconds = "durationMs" in change ? 30 : 45;
    const { clip } = await shown();
    expect(clip).toMatchObject({ startSeconds, seconds, version: clip.cut });
    expect(clip.cut).toMatch(new RegExp(`^cut-${startSeconds}-[0-9a-f]{8}$`));
  });
});

describe("the file of the short", () => {
  it("is made once and sent to listeners under its version", async () => {
    const { shown, hear, workspaceId } = await inPool({ clipStart: 60 });
    expect(await tend(null)).toEqual({ made: 0, failed: 0, removed: 0 });
    expect(await tend()).toEqual({ made: 1, failed: 0, removed: 0 });
    expect(await tend()).toEqual({ made: 0, failed: 0, removed: 0 });
    const { version } = (await shown()).clip;
    expect(await hear(version)).toBe("part from 60 for 45");
    expect(await hear(randomUUID())).toBe(404);
    // The upload, its lighter copy and the part.
    expect(await filesOf(workspaceId)).toBe(3);
  });

  it("is cut from the FLAC that an upload is kept as", async () => {
    const { trackId } = await inPool();
    const now = new Date();
    const [row] = await db()
      .update(trackAudio)
      .set({ packedAt: now, packedSizeBytes: 10, originalRemovedAt: now })
      .where(eq(trackAudio.trackId, trackId))
      .returning({ key: trackAudio.storageKey });
    const encoder = fakeEncoder();
    await tend(encoder);
    expect(encoder.inputs).toEqual([path.basename(row!.key).replace(".wav", ".flac")]);
  });

  it("gives way to a new one when the artist moves the start", async () => {
    const { shown, hear, workspaceId, trackId } = await inPool({ clipStart: 60 });
    await tend();
    const before = (await shown()).clip.version;
    expect(await moveClip(workspaceId, trackId, 100)).toBe(true);
    // The server cuts it for each listener until the worker comes by.
    const moved = (await shown()).clip;
    expect(moved).toMatchObject({ startSeconds: 100, seconds: 45, version: moved.cut });
    expect(await hear(before)).toBe(404);
    expect((await tend()).made).toBe(1);
    const after = (await shown()).clip.version;
    expect(after).not.toBe(before);
    expect(await hear(before)).toBe(404);
    expect(await hear(after)).toBe("part from 100 for 45");
    expect(await filesOf(workspaceId)).toBe(3);
  });

  it("is thrown away when the start moves, or the track leaves, while it is made", async () => {
    for (const change of ["move", "leave"] as const) {
      const { workspaceId, trackId, entryId } = await inPool({ clipStart: 60 });
      const encoder = fakeEncoder();
      let changed = false;
      await tend({
        async encode(job) {
          await encoder.encode(job);
          if (changed) return;
          changed = true;
          if (change === "move") await moveClip(workspaceId, trackId, 100);
          else await takeOutOfPool(workspaceId, trackId);
        },
      });
      const rows = await db().select().from(poolClip).where(eq(poolClip.entryId, entryId));
      expect(rows.map((row) => row.startSeconds)).toEqual(change === "move" ? [100] : []);
      expect(await filesOf(workspaceId)).toBe(change === "move" ? 3 : 2);
      await takeOutOfPool(workspaceId, trackId);
    }
  });

  it("goes when the stay ends, however it ends", async () => {
    const ends = {
      taken: (it: Awaited<ReturnType<typeof inPool>>) => takeOutOfPool(it.workspaceId, it.trackId),
      over: (it: Awaited<ReturnType<typeof inPool>>) =>
        db()
          .update(poolEntry)
          .set({ startsAt: sql`now() - interval '2 days'`, endsAt: sql`now() - interval '1 day'` })
          .where(eq(poolEntry.id, it.entryId)),
      removed: (it: Awaited<ReturnType<typeof inPool>>) =>
        db()
          .update(poolEntry)
          .set({ removedAt: new Date(), removedReason: "Somebody else's track" })
          .where(eq(poolEntry.id, it.entryId)),
    };
    for (const end of Object.values(ends)) {
      const stay = await inPool();
      await tend();
      expect(await filesOf(stay.workspaceId)).toBe(3);
      await end(stay);
      expect(await tend()).toEqual({ made: 0, failed: 0, removed: 1 });
      expect(await filesOf(stay.workspaceId)).toBe(2);
    }
  });

  it("goes at once with the upload it was cut from", async () => {
    const replaced = await inPool();
    await tend();
    const { cut } = (await replaced.shown()).clip;
    const body = new Blob([new Uint8Array(Buffer.concat([Buffer.from("ID3"), POOL_FILE]))]);
    const upload = { fileName: "new.mp3", body: body.stream() };
    expect(await uploadTrackAudio(replaced.workspaceId, replaced.trackId, upload)).toMatchObject({
      ok: true,
    });
    expect(await filesOf(replaced.workspaceId)).toBe(1);
    const { clip } = await replaced.shown();
    expect(clip.version).toBe(clip.cut);
    // Nobody gets the rest of the old upload's short out of the new one.
    expect(clip.cut).not.toBe(cut);
    expect(await replaced.hear(cut)).toBe(404);
    expect((await tend()).made).toBe(1);

    const removed = await inPool();
    await tend();
    expect(await removeTrackAudio(removed.workspaceId, removed.trackId)).toEqual({ ok: true });
    expect(await filesOf(removed.workspaceId)).toBe(0);
  });

  it("is tried again after a restart when it could not be made", async () => {
    const { shown, workspaceId } = await inPool();
    expect(await tend(broken)).toEqual({ made: 0, failed: 1, removed: 0 });
    expect(await tend()).toEqual({ made: 0, failed: 0, removed: 0 });
    expect((await shown()).clip.version).toMatch(/^cut-0-/);
    expect(await filesOf(workspaceId)).toBe(2);
    expect(await forgetFailedPoolFiles()).toBe(1);
    expect((await tend()).made).toBe(1);
  });

  it("is made again after a restart when its file is gone", async () => {
    const { shown, hear } = await inPool({ clipStart: 60 });
    const kept = await inPool();
    await tend();
    const before = (await db().select().from(poolClip)).find((row) => row.startSeconds === 60)!;
    await rm(path.join(uploads, before.storageKey!));
    expect(await forgetFailedPoolFiles()).toBe(1);
    expect((await tend()).made).toBe(1);
    expect(await filesOf(kept.workspaceId)).toBe(3);
    // The newest is shown first, so take the other one out to read this one.
    await takeOutOfPool(kept.workspaceId, kept.trackId);
    expect(await hear((await shown()).clip.version)).toBe("part from 60 for 45");
  });

  it("is tried again at the next run when something else than the programs failed", async () => {
    const { workspaceId } = await inPool();
    const away: ClipEncoder = { encode: () => Promise.reject(new Error("the disk was away")) };
    expect(await tend(away)).toEqual({ made: 0, failed: 0, removed: 0 });
    expect(await db().select().from(poolClip)).toEqual([]);
    expect(await filesOf(workspaceId)).toBe(2);
    expect((await tend()).made).toBe(1);
  });

  it("never stands in the way of a new upload that comes while it is saved", async () => {
    const { workspaceId, trackId } = await inPool();
    let tending: ReturnType<typeof tend> | undefined;
    await db().transaction(async (tx) => {
      // What replacing an upload does, in its order, with the worker in between.
      await tx.select().from(workspace).where(eq(workspace.id, workspaceId)).for("update");
      tending = tend();
      await expect
        .poll(async () => {
          const { rows } = await db().execute(
            sql`select 1 from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows.length;
        })
        .toBe(1);
      await tx.delete(trackAudio).where(eq(trackAudio.trackId, trackId));
    });
    // The database stopped neither: the worker waited, and saw that the upload went.
    expect(await tending).toEqual({ made: 1, failed: 0, removed: 0 });
    expect(await db().select().from(poolClip)).toEqual([]);
    expect(await filesOf(workspaceId)).toBe(2);
  });

  it("is heard under the same rules as the whole track", async () => {
    const { shown, hear, workspaceId, trackId, entryId } = await inPool({ clipStart: 60 });
    await tend();
    const { version } = (await shown()).clip;
    const listener = await createRegular();
    const part = "part from 60 for 45";
    expect(await hear(version, listener)).toBe(part);
    const counted = async () => {
      const rows = await db().select().from(poolListen).where(eq(poolListen.userId, listener));
      return rows.reduce((sum, row) => sum + row.bytesServed, 0);
    };
    await expect.poll(counted).toBe(part.length);
    await db()
      .update(poolListen)
      .set({ bytesServed: LISTENER_BYTES_A_DAY })
      .where(and(eq(poolListen.userId, listener), eq(poolListen.entryId, entryId)));
    expect(await hear(version, listener)).toBe(429);
    await takeOutOfPool(workspaceId, trackId);
    expect(await hear(version, await createRegular())).toBe(404);
  });
});

describe("moveClip", () => {
  it("moves only a track of this artist that is in the pool", async () => {
    const { workspaceId, trackId, shown } = await inPool({ clipStart: 60 });
    const stranger = await createArtist();
    expect(await moveClip(stranger.workspaceId, trackId, 100)).toBe(false);
    expect((await shown()).clip.startSeconds).toBe(60);
    expect(await moveClip(workspaceId, trackId, 5000)).toBe(true);
    expect((await shown()).clip.startSeconds).toBe(135);
    await takeOutOfPool(workspaceId, trackId);
    expect(await moveClip(workspaceId, trackId, 10)).toBe(false);
  });
});
