import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createListenFixture,
  createReleaseFixture,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { noiseWav } from "@tests/marks/generated-sound";
import { createFakeMarkingTool, quietWav, type FakeMarkingTool } from "@tests/support/fake-marking";
import { MarkingError } from "@/server/audio/marking-tool";
import { signDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { downloadMark, listenLink } from "@/server/db/schema";
import { ensureWatermarkKey } from "@/server/repositories/download-marks";
import { latestLeakCheck, startLeakCheck } from "./leak-checks";
import { streamDownloadFile } from "./listening-media";
import { uploadTrackAudio } from "./track-audio";

const uploads = process.env.UPLOADS_DIR ?? "";

let tool: FakeMarkingTool;
beforeEach(() => {
  tool = createFakeMarkingTool();
});
afterAll(() => rm(uploads, { recursive: true, force: true }));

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

const start = (workspaceId: string, bytes: Uint8Array, using: FakeMarkingTool | null = tool) =>
  startLeakCheck(
    workspaceId,
    { fileName: "leaked.wav", body: bodyOf(bytes), declaredBytes: null },
    { tool: using },
  );

async function resultOf(workspaceId: string) {
  return vi.waitFor(() => {
    const check = latestLeakCheck(workspaceId);
    if (!check || check.state === "checking") throw new Error("still checking");
    return check;
  });
}

const leftovers = () => readdir(path.join(uploads, ".marked", "work")).catch(() => []);

describe("checking a leaked file", () => {
  it("names whose copy it was and deletes the file", async () => {
    const fixture = await trackFor();
    const leaked = await downloadOf(fixture);
    expect(await start(fixture.workspaceId, leaked)).toMatchObject({ ok: true });
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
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
    await start(fixture.workspaceId, leaked);
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "done",
      matches: [{ trackTitle: "Night Drive", recipientName: "Avery Quinn" }],
    });
    expect(tool.searches).toEqual([false]);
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
    await start(fixture.workspaceId, old);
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
      expect(await start(avery.workspaceId, files[index] ?? Buffer.alloc(0))).toMatchObject({
        ok: true,
      });
      expect(await resultOf(avery.workspaceId)).toMatchObject({
        state: "done",
        matches: [{ trackTitle: title, recipientName: name }],
      });
    }
  });

  it("tries again for a changed speed, then says no mark was found", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    await start(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(tool.searches).toEqual([false, true]);
    expect(await leftovers()).toEqual([]);
  });

  it("tells another workspace nothing about the file", async () => {
    const owner = await trackFor();
    const other = await trackFor();
    await downloadOf(other);
    await start(other.workspaceId, await downloadOf(owner));
    expect(await resultOf(other.workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(latestLeakCheck(owner.workspaceId)).toBeNull();
  });

  it("finds no mark in a workspace that never marked a file, without a search", async () => {
    const workspaceId = await createWorkspace();
    await start(workspaceId, quietWav());
    expect(await resultOf(workspaceId)).toMatchObject({ state: "done", matches: [] });
    expect(tool.searches).toEqual([]);
  });

  it("finds nothing once the link and its mark are gone", async () => {
    const fixture = await trackFor();
    const leaked = await downloadOf(fixture);
    await db().delete(listenLink).where(eq(listenLink.id, fixture.linkId));
    await start(fixture.workspaceId, leaked);
    expect(await resultOf(fixture.workspaceId)).toMatchObject({ state: "done", matches: [] });
  });
});

describe("a check that cannot give an answer", () => {
  it("never reads as 'no mark', and the file is still deleted", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    tool.broken = true;
    await start(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "failed",
      error: "unreadable",
    });
    expect(await leftovers()).toEqual([]);

    tool.find = () => Promise.reject(new MarkingError("timeout"));
    await start(fixture.workspaceId, quietWav());
    expect(await resultOf(fixture.workspaceId)).toMatchObject({
      state: "failed",
      error: "took_too_long",
    });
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
        { tool },
      ),
    ).toEqual({ ok: false, error: "too_large" });
    expect(latestLeakCheck(workspaceId)).toBeNull();
    expect(await leftovers()).toEqual([]);
  });

  it("is refused while another check of the workspace runs, not for other workspaces", async () => {
    const fixture = await trackFor();
    await downloadOf(fixture);
    const other = await createWorkspace();
    let finish: (marks: string[]) => void = () => undefined;
    tool.find = () => new Promise((resolve) => (finish = resolve));
    await start(fixture.workspaceId, quietWav());
    await vi.waitFor(() => expect(latestLeakCheck(fixture.workspaceId)?.state).toBe("checking"));
    expect(await start(fixture.workspaceId, quietWav())).toEqual({ ok: false, error: "running" });
    expect(await start(other, quietWav())).toMatchObject({ ok: true });
    tool.find = () => Promise.resolve([]);
    finish([]);
    expect((await resultOf(fixture.workspaceId)).state).toBe("done");
    expect((await resultOf(other)).state).toBe("done");
  });

  it("is refused after ten in an hour", async () => {
    const workspaceId = await createWorkspace();
    for (let index = 0; index < 10; index += 1) {
      expect(await start(workspaceId, quietWav())).toMatchObject({ ok: true });
      await resultOf(workspaceId);
    }
    expect(await start(workspaceId, quietWav())).toEqual({ ok: false, error: "too_many" });
  });

  it("is refused on a server without the marking programs", async () => {
    const workspaceId = await createWorkspace();
    expect(await start(workspaceId, quietWav(), null)).toEqual({
      ok: false,
      error: "not_available",
    });
  });
});
