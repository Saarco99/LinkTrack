import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { PgBoss, type UpdateOptions } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createListenFixture,
  createReleaseFixture,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { createFakeMarkingTool, quietWav, type FakeMarkingTool } from "@tests/support/fake-marking";
import { createLogger } from "@/lib/logger";
import { MarkingError, type MarkingTool } from "@/server/audio/marking-tool";
import { signDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { downloadMark, listenLink } from "@/server/db/schema";
import { HOLD_SECONDS, type LeakCheck } from "@/server/domain/leaks/checks";
import { registerLeakCheckJobs } from "@/server/jobs";
import { LEAK_CHECK_QUEUE } from "@/server/jobs/leak-checks";
import { ensureWatermarkKey } from "@/server/repositories/download-marks";
import { leakCheck, purgeLeakChecks, removeLeftoverLeakFiles, startLeakCheck } from "./leak-checks";
import { streamDownloadFile } from "./listening-media";
import { uploadTrackAudio } from "./track-audio";

// A check goes through the queue, which the worker asks every half second.
vi.setConfig({ testTimeout: 60_000 });

const uploads = process.env.UPLOADS_DIR ?? "";
const leakDir = path.join(uploads, ".marked", "leaks");
const MINUTE = 60_000;

/*
 * Each web process has a queue client of its own, and the check runs in the
 * worker. Two web clients stand for two web processes, or for one before and
 * after a restart: what one knows, the other must know too.
 */
let worker: PgBoss;
let web: PgBoss;
let otherWeb: PgBoss;

let tool: FakeMarkingTool;
// The worker is registered once; it uses the tool of the test that runs.
const currentTool: MarkingTool = {
  add: (job) => tool.add(job),
  find: (job) => tool.find(job),
  addShort: (job) => tool.addShort(job),
  findShort: (job) => tool.findShort(job),
  decode: (input) => tool.decode(input),
  encodeMp3: (job) => tool.encodeMp3(job),
};

const quiet = createLogger({ level: "error" });
const startWorker = () =>
  registerLeakCheckJobs(worker, quiet, { tool: currentTool, pollingIntervalSeconds: 0.5 });
const stopWorker = () => worker.offWork(LEAK_CHECK_QUEUE);

const webClient = () =>
  new PgBoss({
    connectionString: process.env.DATABASE_URL ?? "",
    supervise: false,
    schedule: false,
    migrate: false,
  }).start();

beforeAll(async () => {
  // The uploads folder outlives a run that was stopped halfway.
  await rm(leakDir, { recursive: true, force: true });
  worker = new PgBoss({ connectionString: process.env.DATABASE_URL ?? "", schedule: false });
  await worker.start();
  await startWorker();
  [web, otherWeb] = await Promise.all([webClient(), webClient()]);
});

afterAll(async () => {
  await Promise.all([web, otherWeb, worker].map((boss) => boss.stop({ graceful: false })));
  // Other files read the queue's tables for the health screen.
  await db().execute(sql`drop schema if exists pgboss cascade`);
  await rm(uploads, { recursive: true, force: true });
});

beforeEach(() => {
  tool = createFakeMarkingTool();
});

const bodyOf = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]).stream();

async function trackFor(wav = quietWav()): Promise<ListenFixture> {
  const fixture = await createListenFixture({ allowDownload: true, downloadUrl: null });
  const result = await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
    fileName: "night.wav",
    body: bodyOf(wav),
  });
  if (!result.ok) throw new Error(result.error);
  return fixture;
}

/** The file the recipient of this link gets. */
async function downloadOf(fixture: ListenFixture, releaseTrackId?: string): Promise<Buffer> {
  const grant = signDownload({ linkId: fixture.linkId, trackId: releaseTrackId ?? null });
  const response = await streamDownloadFile(
    {
      token: fixture.token,
      track: releaseTrackId ?? null,
      expires: String(grant.expires),
      signature: grant.signature,
      range: null,
    },
    { tool },
  );
  return Buffer.from(await response.arrayBuffer());
}

const start = (
  workspaceId: string,
  bytes: Uint8Array,
  options: { using?: FakeMarkingTool | null; boss?: PgBoss; now?: Date } = {},
) =>
  startLeakCheck(
    workspaceId,
    { fileName: "leaked.wav", body: bodyOf(bytes), declaredBytes: null },
    {
      tool: options.using === undefined ? tool : options.using,
      boss: options.boss ?? web,
      now: options.now,
    },
  );

async function started(
  workspaceId: string,
  bytes: Uint8Array,
  options: { boss?: PgBoss; now?: Date } = {},
): Promise<LeakCheck> {
  const result = await start(workspaceId, bytes, options);
  if (!result.ok) throw new Error(result.error);
  return result.check;
}

/** The check once the worker has ended it, as any web process reads it. */
async function resultOf(workspaceId: string, id?: string, boss = otherWeb): Promise<LeakCheck> {
  return vi.waitFor(
    async () => {
      const check = await leakCheck(workspaceId, id ?? null, { boss });
      if (!check || check.state === "checking") throw new Error("still checking");
      return check;
    },
    { timeout: 15_000, interval: 100 },
  );
}

/** A file that arrives only when the test says so, as a slow upload does. */
function slowBody(bytes: Uint8Array) {
  const sent: { finish?: () => void } = {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      sent.finish = () => {
        controller.enqueue(new Uint8Array(bytes));
        controller.close();
      };
    },
  });
  return { body, finish: () => sent.finish?.() };
}

const leftovers = async () => (await readdir(leakDir).catch(() => [])).sort();

describe("checking a leaked file", () => {
  it("names whose copy it was and deletes the file", async () => {
    const fixture = await trackFor();
    const leaked = await downloadOf(fixture);
    const check = await started(fixture.workspaceId, leaked);
    expect(check).toMatchObject({ state: "checking", fileName: "leaked.wav" });
    expect(await resultOf(fixture.workspaceId, check.id)).toMatchObject({
      id: check.id,
      state: "done",
      fileName: "leaked.wav",
      matches: [{ trackTitle: "Night Drive", recipientName: "Avery Quinn" }],
    });
    // The quick search found it, so the slow one never ran.
    expect(tool.searches).toEqual([false]);
    expect(await leftovers()).toEqual([]);
  });

  it("finds the short mark of a whole track before the slow search", async () => {
    const fixture = await trackFor(noiseWav(60, { sampleRate: 8000 }));
    const leaked = await downloadOf(fixture);
    expect(tool.added).toEqual([]);
    await started(fixture.workspaceId, leaked);
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "done",
      matches: [{ trackTitle: "Night Drive", recipientName: "Avery Quinn" }],
    });
    expect(tool.searches).toEqual([false]);
    expect(await leftovers()).toEqual([]);
  });

  it.each([
    ["AIFF", aiffFrom],
    ["FLAC", flacFrom],
  ])("takes an %s someone made of the copy", async (_, packed) => {
    const fixture = await trackFor(noiseWav(60, { sampleRate: 8000 }));
    const copy = await downloadOf(fixture);
    // The fake programs read plain bytes; the real ones are checked in tests/marks.
    tool.heard = copy;
    await started(fixture.workspaceId, packed(copy));
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "done",
      matches: [{ trackTitle: "Night Drive", recipientName: "Avery Quinn" }],
    });
    expect(await leftovers()).toEqual([]);
  });

  it("still finds a copy from before short marks, marked from start to end", async () => {
    const master = noiseWav(60, { sampleRate: 8000 });
    const fixture = await trackFor(master);
    await downloadOf(fixture);
    const [row] = await db()
      .select()
      .from(downloadMark)
      .where(eq(downloadMark.listenLinkId, fixture.linkId));
    const key = await ensureWatermarkKey(fixture.workspaceId);
    const old = Buffer.from(master);
    old.write(`{{${key.slice(0, 8)}:${row?.mark}}}`, 64);
    const before = tool.shortSearches;
    await started(fixture.workspaceId, old);
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "done",
      matches: [{ recipientName: "Avery Quinn" }],
    });
    expect(tool.searches).toEqual([false]);
    expect(tool.shortSearches).toBe(before);
  });

  it("names the right person and the right track of a release", async () => {
    const avery = await createReleaseFixture({
      titles: ["Night Drive", "Slow Tide"],
      allowDownload: true,
      downloadUrl: null,
    });
    const [first = "", second = ""] = avery.trackIds;
    for (const trackId of avery.trackIds) {
      await uploadTrackAudio(avery.workspaceId, trackId, {
        fileName: "master.wav",
        body: bodyOf(quietWav()),
      });
    }
    const jonas = await createListenFixture({
      workspaceId: avery.workspaceId,
      reuse: { trackId: first, campaignId: avery.campaignId },
      contactName: "Jonas Example",
      allowDownload: true,
    });
    const copies = [
      { fixture: avery, trackId: first, name: "Avery Quinn", title: "Night Drive" },
      { fixture: avery, trackId: second, name: "Avery Quinn", title: "Slow Tide" },
      { fixture: jonas, trackId: first, name: "Jonas Example", title: "Night Drive" },
      { fixture: jonas, trackId: second, name: "Jonas Example", title: "Slow Tide" },
    ];
    const files: Buffer[] = [];
    for (const { fixture, trackId } of copies) files.push(await downloadOf(fixture, trackId));
    for (const [index, { name, title }] of copies.entries()) {
      const check = await started(avery.workspaceId, files[index] ?? Buffer.alloc(0));
      expect(await resultOf(avery.workspaceId, check.id)).toMatchObject({
        state: "done",
        matches: [{ trackTitle: title, recipientName: name }],
      });
    }
  });

  it("tries again for a changed speed, then says no mark was found", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    await started(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(tool.searches).toEqual([false, true]);
    expect(await leftovers()).toEqual([]);
  });

  it("tells another workspace nothing about the file", async () => {
    const owner = await trackFor();
    const other = await trackFor();
    await downloadOf(other);
    const check = await started(other.workspaceId, await downloadOf(owner));
    expect(await resultOf(other.workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(await leakCheck(owner.workspaceId, null, { boss: web })).toBeNull();
    // Asked for by its id, another workspace's check gives nothing of itself away.
    expect(await leakCheck(owner.workspaceId, check.id, { boss: web })).toEqual({
      id: check.id,
      fileName: null,
      state: "failed",
      error: "interrupted",
    });
  });

  it("finds no mark in a workspace that never marked a file, without a search", async () => {
    const workspaceId = await createWorkspace();
    await started(workspaceId, quietWav());
    expect(await resultOf(workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(tool.searches).toEqual([]);
  });

  it("finds nothing once the link and its mark are gone", async () => {
    const fixture = await trackFor();
    const leaked = await downloadOf(fixture);
    await db().delete(listenLink).where(eq(listenLink.id, fixture.linkId));
    await started(fixture.workspaceId, leaked);
    expect(await resultOf(fixture.workspaceId)).toMatchObject({ state: "done", matches: [] });
  });
});

describe("a check that cannot give an answer", () => {
  it("never reads as 'no mark', and the file is still deleted", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    tool.broken = true;
    await started(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "failed",
      error: "unreadable",
    });
    expect(await leftovers()).toEqual([]);

    tool.find = () => Promise.reject(new MarkingError("timeout"));
    await started(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "failed",
      error: "took_too_long",
    });
    expect(await leftovers()).toEqual([]);
  });

  it("is refused for anything but audio, for empty files and for files too large", async () => {
    const workspaceId = await createWorkspace();
    const zip = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(2000)]);
    expect(await start(workspaceId, zip)).toEqual({ ok: false, error: "not_audio" });
    expect(await start(workspaceId, Buffer.alloc(0))).toEqual({ ok: false, error: "empty" });
    expect(
      await startLeakCheck(
        workspaceId,
        { fileName: "x.wav", body: bodyOf(quietWav()), declaredBytes: 301 * 1024 * 1024 },
        { tool, boss: web },
      ),
    ).toEqual({ ok: false, error: "too_large" });
    expect(await leakCheck(workspaceId, null, { boss: web })).toBeNull();
    expect(await leftovers()).toEqual([]);
  });

  it("is refused on a server without the marking programs", async () => {
    const workspaceId = await createWorkspace();
    expect(await start(workspaceId, quietWav(), { using: null })).toEqual({
      ok: false,
      error: "not_available",
    });
  });

  it("is refused before the file arrives while the worker has not made its queue yet", async () => {
    const workspaceId = await createWorkspace();
    // A queue store without the check queue, as during a deploy whose worker is still old.
    const early = await new PgBoss({
      connectionString: process.env.DATABASE_URL ?? "",
      schema: "pgboss_early",
      supervise: false,
      schedule: false,
    }).start();
    try {
      const upload = slowBody(quietWav());
      expect(
        await startLeakCheck(
          workspaceId,
          { fileName: "leaked.wav", body: upload.body, declaredBytes: null },
          { tool, boss: early },
        ),
      ).toEqual({ ok: false, error: "not_available" });
      expect(await leftovers()).toEqual([]);
    } finally {
      await early.stop({ graceful: false });
      await db().execute(sql`drop schema if exists pgboss_early cascade`);
    }
  });
});

describe("limits that hold for every web process", () => {
  it("allows one check at a time per workspace, not per process", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    const other = await createWorkspace();
    // The search the worker is on, held open until the end of the test.
    const search: { finish?: (marks: string[]) => void } = {};
    tool.find = () => new Promise((resolve) => (search.finish = resolve));
    const check = await started(fixture.workspaceId, quietWav(), { boss: web });
    await vi.waitFor(() => expect(search.finish).toBeDefined(), { timeout: 15_000 });
    expect(await leakCheck(fixture.workspaceId, check.id, { boss: otherWeb })).toMatchObject({
      state: "checking",
    });
    for (const boss of [web, otherWeb]) {
      expect(await start(fixture.workspaceId, quietWav(), { boss })).toEqual({
        ok: false,
        error: "running",
      });
    }
    // Another workspace waits for the worker, but is not refused.
    const waiting = await started(other, quietWav(), { boss: otherWeb });
    expect(await leakCheck(other, waiting.id, { boss: web })).toMatchObject({ state: "checking" });
    tool.find = () => Promise.resolve([]);
    search.finish?.([]);
    expect((await resultOf(fixture.workspaceId, check.id)).state).toBe("done");
    expect((await resultOf(other, waiting.id)).state).toBe("done");
    expect(await leftovers()).toEqual([]);
  });

  it("lets one of two uploads at once through, before either file has arrived", async () => {
    const workspaceId = await createWorkspace();
    const uploads = [slowBody(quietWav()), slowBody(quietWav())];
    const ended: Awaited<ReturnType<typeof startLeakCheck>>[] = [];
    const runs = uploads.map(({ body }, index) =>
      startLeakCheck(
        workspaceId,
        { fileName: "leaked.wav", body, declaredBytes: null },
        { tool, boss: index === 0 ? web : otherWeb },
      ).then((result) => {
        ended.push(result);
        return result;
      }),
    );
    // One is refused at once, so it never takes the room or the time of a file.
    await vi.waitFor(() => expect(ended).toEqual([{ ok: false, error: "running" }]), {
      timeout: 15_000,
    });
    for (const upload of uploads) upload.finish();
    const results = await Promise.all(runs);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const [through] = results.flatMap((result) => (result.ok ? [result.check] : []));
    expect((await resultOf(workspaceId, through?.id)).state).toBe("done");
    expect(await leftovers()).toEqual([]);
  });

  it("does not let a late push-back of the start delay a released check", async () => {
    const workspaceId = await createWorkspace();
    // Each push-back of the start reaches the database 300 ms after it was sent.
    const slowHolds = new Proxy(web, {
      get(target, property) {
        if (property === "update") {
          return async (name: string, data: object | undefined, options?: UpdateOptions) => {
            if (options?.startAfter === HOLD_SECONDS) {
              await new Promise((resolve) => setTimeout(resolve, 300));
            }
            return target.update(name, data, options);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? (value as () => unknown).bind(target) : value;
      },
    });
    const upload = slowBody(quietWav());
    const running = startLeakCheck(
      workspaceId,
      { fileName: "leaked.wav", body: upload.body, declaredBytes: null },
      { tool, boss: slowHolds, holdEveryMs: 50 },
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    upload.finish();
    const result = await running;
    if (!result.ok) throw new Error(result.error);
    // A start pushed 90 s ahead after the release would keep the worker away that long.
    expect((await resultOf(workspaceId, result.check.id)).state).toBe("done");
  });

  it("says a check was interrupted when its file went while it arrived", async () => {
    const workspaceId = await createWorkspace();
    const upload = slowBody(quietWav());
    const result = startLeakCheck(
      workspaceId,
      { fileName: "leaked.wav", body: upload.body, declaredBytes: null },
      { tool, boss: web },
    );
    await vi.waitFor(async () => expect(await leftovers()).toHaveLength(1), { timeout: 15_000 });
    // As the worker does with the file of a check whose place lapsed.
    const [name] = await leftovers();
    await rm(path.join(leakDir, name ?? ""));
    upload.finish();
    const ended = await result;
    expect(ended).toMatchObject({ ok: true, check: { state: "failed", error: "interrupted" } });
    if (!ended.ok) return;
    expect(await leakCheck(workspaceId, ended.check.id, { boss: otherWeb })).toMatchObject({
      state: "failed",
      error: "interrupted",
    });
    expect(await leftovers()).toEqual([]);
  });

  it("counts a refused file toward the hour, as a check", async () => {
    const workspaceId = await createWorkspace();
    const zip = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(2000)]);
    for (let index = 0; index < 10; index += 1) {
      const boss = index % 2 === 0 ? web : otherWeb;
      expect(await start(workspaceId, zip, { boss })).toEqual({ ok: false, error: "not_audio" });
    }
    expect(await start(workspaceId, quietWav())).toEqual({ ok: false, error: "too_many" });
    expect(await leakCheck(workspaceId, null, { boss: web })).toBeNull();
    expect(await leftovers()).toEqual([]);
  });

  it("counts ten checks an hour per workspace, whichever process took them", async () => {
    const workspaceId = await createWorkspace();
    for (let index = 0; index < 10; index += 1) {
      const boss = index % 2 === 0 ? web : otherWeb;
      const check = await started(workspaceId, quietWav(), { boss });
      await resultOf(workspaceId, check.id);
    }
    for (const boss of [web, otherWeb]) {
      expect(await start(workspaceId, quietWav(), { boss })).toEqual({
        ok: false,
        error: "too_many",
      });
    }
    expect(await leftovers()).toEqual([]);
  });

  it("keeps a check through a restart of the web process that took it", async () => {
    const workspaceId = await createWorkspace();
    const before = await webClient();
    const check = await started(workspaceId, quietWav(), { boss: before });
    await before.stop({ graceful: false });
    const after = await webClient();
    try {
      expect(await resultOf(workspaceId, check.id, after)).toMatchObject({
        id: check.id,
        state: "done",
        fileName: "leaked.wav",
      });
    } finally {
      await after.stop({ graceful: false });
    }
  });
});

describe("a check that was interrupted", () => {
  /** A check taken by a worker that then stopped without a word. */
  async function takenByLostWorker(workspaceId: string): Promise<LeakCheck> {
    await stopWorker();
    try {
      const check = await started(workspaceId, quietWav());
      const [job] = await web.fetch(LEAK_CHECK_QUEUE);
      expect(job?.id).toBe(check.id);
      return check;
    } finally {
      await startWorker();
    }
  }

  it("says so when the check is unknown, so the page stops asking", async () => {
    const workspaceId = await createWorkspace();
    const id = randomUUID();
    expect(await leakCheck(workspaceId, id, { boss: web })).toEqual({
      id,
      fileName: null,
      state: "failed",
      error: "interrupted",
    });
  });

  it("says so once the worker that had it stops answering, and lets a new one start", async () => {
    const workspaceId = await createWorkspace();
    const check = await takenByLostWorker(workspaceId);
    expect(await leakCheck(workspaceId, check.id, { boss: web })).toMatchObject({
      state: "checking",
    });
    const later = new Date(Date.now() + 5 * MINUTE);
    expect(await leakCheck(workspaceId, check.id, { boss: otherWeb, now: later })).toEqual({
      id: check.id,
      fileName: "leaked.wav",
      state: "failed",
      error: "interrupted",
    });
    // The lost check does not keep the workspace's one place.
    const next = await started(workspaceId, quietWav(), { boss: otherWeb, now: later });
    expect((await resultOf(workspaceId, next.id)).state).toBe("done");
    expect(await leakCheck(workspaceId, check.id, { boss: web })).toMatchObject({
      state: "failed",
      error: "interrupted",
    });
    expect(await leftovers()).toEqual([]);
  });

  it("says so when the queue gave the check up", async () => {
    const workspaceId = await createWorkspace();
    const check = await takenByLostWorker(workspaceId);
    await web.fail(LEAK_CHECK_QUEUE, check.id, { message: "heartbeat lost" });
    expect(await leakCheck(workspaceId, check.id, { boss: otherWeb })).toMatchObject({
      state: "failed",
      error: "interrupted",
    });
    expect(await leakCheck(workspaceId, null, { boss: otherWeb })).toMatchObject({
      id: check.id,
      state: "failed",
      error: "interrupted",
    });
    // Its file goes at the worker's next sweep.
    expect(await leftovers()).toEqual([check.id]);
    expect(await removeLeftoverLeakFiles(worker, new Date())).toBe(1);
    expect(await leftovers()).toEqual([]);
  });

  it("is busy when no worker took it in time, and a late worker does not search", async () => {
    const workspaceId = await createWorkspace();
    await stopWorker();
    let id: string | undefined;
    try {
      const check = await started(workspaceId, quietWav());
      id = check.id;
      const later = new Date(Date.now() + 21 * MINUTE);
      expect(await leakCheck(workspaceId, id, { boss: web, now: later })).toMatchObject({
        state: "failed",
        error: "busy",
      });
      // The worker reads the check's age from the database's clock, not this test's.
      await db().execute(
        sql`update pgboss.job set created_on = created_on - interval '21 minutes',
              start_after = start_after - interval '21 minutes'
            where name = ${LEAK_CHECK_QUEUE} and id = ${id}`,
      );
    } finally {
      await startWorker();
    }
    expect(await resultOf(workspaceId, id)).toMatchObject({ state: "failed", error: "busy" });
    // The page said so at once; the worker that takes it later ends it the same way.
    await vi.waitFor(
      async () => {
        const [job] = await worker.findJobs(LEAK_CHECK_QUEUE, { id });
        expect(job).toMatchObject({ state: "completed", output: { error: "busy" } });
      },
      { timeout: 15_000, interval: 100 },
    );
    expect(tool.searches).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });
});

describe("clean-up", () => {
  it("deletes results an hour after their check ended", async () => {
    const workspaceId = await createWorkspace();
    const check = await started(workspaceId, quietWav());
    await resultOf(workspaceId, check.id);
    const soon = new Date(Date.now() + 59 * MINUTE);
    expect(await leakCheck(workspaceId, null, { boss: web, now: soon })).toMatchObject({
      id: check.id,
      state: "done",
    });
    await purgeLeakChecks(worker, soon);
    expect(await worker.findJobs(LEAK_CHECK_QUEUE, { id: check.id })).toHaveLength(1);

    const later = new Date(Date.now() + 61 * MINUTE);
    expect(await leakCheck(workspaceId, null, { boss: web, now: later })).toBeNull();
    expect(await purgeLeakChecks(worker, later)).toBeGreaterThanOrEqual(1);
    expect(await worker.findJobs(LEAK_CHECK_QUEUE, { id: check.id })).toEqual([]);
  });

  it("deletes files that no check needs, once they are done being uploaded", async () => {
    const workspaceId = await createWorkspace();
    await stopWorker();
    try {
      const waiting = await started(workspaceId, quietWav());
      const failed = await started(await createWorkspace(), quietWav());
      await web.fail(LEAK_CHECK_QUEUE, failed.id);
      await mkdir(leakDir, { recursive: true });
      const [crashed, uploading] = [randomUUID(), randomUUID()];
      for (const name of [crashed, uploading, "stray"]) {
        await writeFile(path.join(leakDir, name), "sound");
      }
      const old = new Date(Date.now() - 2 * 60 * MINUTE);
      // Left by a web process that stopped after saving the file.
      await utimes(path.join(leakDir, crashed), old, old);
      await utimes(path.join(leakDir, "stray"), old, old);
      // The file of a check that waits or runs stays, however old.
      await utimes(path.join(leakDir, waiting.id), old, old);

      expect(await removeLeftoverLeakFiles(worker, new Date())).toBe(3);
      expect(await leftovers()).toEqual([uploading, waiting.id].sort());
      await rm(path.join(leakDir, uploading));
    } finally {
      await startWorker();
    }
    await resultOf(workspaceId);
    expect(await leftovers()).toEqual([]);
  });
});
