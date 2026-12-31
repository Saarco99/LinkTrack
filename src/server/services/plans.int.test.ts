import { writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createSubscription, createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { signDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { trackAudio, workspacePlanGrant, workspaceSubscription } from "@/server/db/schema";
import { activeGrant, grantPlan, revokeGrant } from "@/server/repositories/billing";
import { newStorageKey, uploadPath } from "@/server/storage/uploads";
import { streamAudio, streamDownloadFile } from "./listening-media";
import { effectivePlan } from "./plans";
import { storageUsage, uploadTrackAudio, workspaceStorageLimit } from "./track-audio";

const GB = 1024 ** 3;
const DAY = 86_400_000;
const now = new Date();

function wav(): ReadableStream<Uint8Array> {
  const bytes = Buffer.alloc(108, 1);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(100, 4);
  bytes.write("WAVE", 8);
  return new Blob([bytes]).stream();
}

const give = (workspaceId: string, plan: "pro" | "max", endsAt: Date | null = null) =>
  grantPlan({ workspaceId, plan, endsAt, note: "Beta tester", grantedBy: null });

describe("workspaceStorageLimit", () => {
  it("stays the server's own limit while plans are off, whatever the rows say", async () => {
    const workspaceId = await createWorkspace();
    await createSubscription(workspaceId, { plan: "pro", status: "active" });
    await give(workspaceId, "max");

    expect(await effectivePlan(workspaceId)).toBe("unlimited");
    // STORAGE_LIMIT_MB's default.
    expect(await workspaceStorageLimit(workspaceId)).toBe(GB);
    expect(await storageUsage(workspaceId)).toEqual({
      usedBytes: 0,
      elsewhereBytes: 0,
      limitBytes: GB,
    });
  });

  it("follows the plan once plans are on", async () => {
    const limit = (workspaceId: string) => workspaceStorageLimit(workspaceId, now, true);
    const basic = await createWorkspace();
    expect(await limit(basic)).toBe(GB);

    const paying = await createWorkspace();
    await createSubscription(paying, { plan: "pro", status: "active" });
    expect(await limit(paying)).toBe(10 * GB);
    await give(paying, "max");
    expect(await limit(paying)).toBe(50 * GB);
    // Another workspace's plan never counts.
    expect(await limit(basic)).toBe(GB);
  });
});

describe("a workspace that drops below what it stores", () => {
  it("refuses new uploads, but keeps every track playing and downloading", async () => {
    const fixture = await createListenFixture({ allowDownload: true, downloadUrl: null });
    const { workspaceId, trackId, token, linkId } = fixture;
    await createSubscription(workspaceId, { plan: "max", status: "active" });
    const upload = async (target: string) =>
      uploadTrackAudio(
        workspaceId,
        target,
        { fileName: "a.wav", body: wav() },
        await workspaceStorageLimit(workspaceId, now, true),
      );
    expect(await upload(trackId)).toMatchObject({ ok: true });
    // 6 GB more. Only the rows: their sizes are what counts towards the limit.
    for (let part = 1; part <= 6; part += 1) {
      await db()
        .insert(trackAudio)
        .values({
          workspaceId,
          trackId: await createTrack(workspaceId, `Long Set ${part}`),
          storageKey: `${workspaceId}/long-set-${part}.wav`,
          originalName: `long-set-${part}.wav`,
          contentType: "audio/wav",
          sizeBytes: GB,
        });
    }
    const nextTrack = await createTrack(workspaceId, "Next One");
    expect(await upload(nextTrack)).toMatchObject({ ok: true });

    await db()
      .update(workspaceSubscription)
      .set({ status: "canceled" })
      .where(eq(workspaceSubscription.workspaceId, workspaceId));

    const anotherTrack = await createTrack(workspaceId, "One More");
    expect(await upload(anotherTrack)).toEqual({ ok: false, error: "storage_full" });
    expect((await storageUsage(workspaceId)).usedBytes).toBe(6 * GB + 2 * 108);

    const copy = Buffer.alloc(60, 2);
    const streamKey = newStorageKey(workspaceId, "mp3");
    await writeFile(uploadPath(streamKey), copy);
    await db()
      .update(trackAudio)
      .set({ streamKey, streamSizeBytes: copy.length })
      .where(eq(trackAudio.trackId, trackId));
    const played = await streamAudio({ token, range: null, copyWanted: true });
    expect(played.status).toBe(200);
    expect(Buffer.from(await played.arrayBuffer())).toEqual(copy);
    const signed = signDownload({ linkId });
    const downloaded = await streamDownloadFile({
      token,
      expires: String(signed.expires),
      signature: signed.signature,
      range: null,
    });
    expect(downloaded.status).toBe(200);
    await downloaded.body?.cancel();
  });
});

describe("given plans", () => {
  it("keeps one current plan per workspace and the earlier ones on record", async () => {
    const workspaceId = await createWorkspace();
    const endsAt = new Date(now.getTime() + 5 * DAY);
    expect(await give(workspaceId, "pro", endsAt)).toBe(true);
    expect(await activeGrant(workspaceId)).toMatchObject({ plan: "pro", endsAt });
    expect(await give(workspaceId, "max")).toBe(true);
    expect(await activeGrant(workspaceId)).toMatchObject({ plan: "max", endsAt: null });

    const rows = await db()
      .select({ plan: workspacePlanGrant.plan, revokedAt: workspacePlanGrant.revokedAt })
      .from(workspacePlanGrant)
      .where(eq(workspacePlanGrant.workspaceId, workspaceId));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.plan === "pro")?.revokedAt).toBeInstanceOf(Date);

    expect(await revokeGrant(workspaceId)).toMatchObject({ plan: "max" });
    expect(await activeGrant(workspaceId)).toBeNull();
    expect(await revokeGrant(workspaceId)).toBeNull();
  });

  it("survives two admins giving a plan at once", async () => {
    const workspaceId = await createWorkspace();
    expect(await Promise.all([give(workspaceId, "pro"), give(workspaceId, "max")])).toEqual([
      true,
      true,
    ]);
    expect(await activeGrant(workspaceId)).not.toBeNull();
  });

  it("gives nothing to a workspace that does not exist", async () => {
    expect(await give("00000000-0000-4000-8000-000000000000", "pro")).toBe(false);
  });
});
