import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { createListenFixture, memberHeaders } from "@tests/integration/listening-fixtures";
import { usesCurrentKey } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  downloadMark,
  listenLink,
  watermarkKey,
  workspaceMember,
} from "@/server/db/schema";
import { eraseContact } from "./contacts";
import {
  ensureDownloadMark,
  ensureWatermarkKey,
  findMarkMatches,
  findShortMarkMatches,
  getMarkPlan,
  keepMarkPlan,
  listMarkPlans,
  readWatermarkKey,
  recordMarkedDownload,
} from "./download-marks";

describe("ensureDownloadMark", () => {
  it("gives each link one random mark, even when asked twice at once", async () => {
    const first = await createListenFixture();
    const second = await createListenFixture({ workspaceId: first.workspaceId });
    const marks = await Promise.all(
      Array.from({ length: 5 }, () =>
        ensureDownloadMark(first.workspaceId, { listenLinkId: first.linkId }, first.trackId),
      ),
    );
    expect(new Set(marks.map((row) => row.id)).size).toBe(1);
    expect(marks[0]!.mark).toMatch(/^[0-9a-f]{32}$/);
    expect(marks[0]!.shortMark).toMatch(/^[0-9a-f]{5}$/);
    expect(new Set(marks.map((row) => row.shortMark)).size).toBe(1);

    const other = await ensureDownloadMark(
      second.workspaceId,
      { listenLinkId: second.linkId },
      second.trackId,
    );
    expect(other.mark).not.toBe(marks[0]!.mark);
    expect(other.shortMark).not.toBe(marks[0]!.shortMark);
  });

  it("gives a copy from before short marks one, and keeps its long mark", async () => {
    const fixture = await createListenFixture();
    const long = "0123456789abcdef0011223344556677";
    await db().insert(downloadMark).values({
      workspaceId: fixture.workspaceId,
      listenLinkId: fixture.linkId,
      trackId: fixture.trackId,
      mark: long,
    });
    const row = await ensureDownloadMark(
      fixture.workspaceId,
      { listenLinkId: fixture.linkId },
      fixture.trackId,
    );
    expect(row.mark).toBe(long);
    expect(row.shortMark).toMatch(/^[0-9a-f]{5}$/);
  });

  it("refuses a link of another workspace", async () => {
    const fixture = await createListenFixture();
    const other = await createWorkspace("Other");
    await expect(
      ensureDownloadMark(other, { listenLinkId: fixture.linkId }, fixture.trackId),
    ).rejects.toThrow();
  });
});

describe("findShortMarkMatches", () => {
  it("names the person only for this track of this workspace", async () => {
    const fixture = await createListenFixture({ contactName: "Lena Okafor" });
    const { workspaceId, linkId, trackId } = fixture;
    const { shortMark } = await ensureDownloadMark(workspaceId, { listenLinkId: linkId }, trackId);
    expect(await findShortMarkMatches(workspaceId, trackId, [shortMark])).toEqual([
      expect.objectContaining({ recipientName: "Lena Okafor", trackId }),
    ]);
    const other = await createListenFixture({ workspaceId });
    expect(await findShortMarkMatches(workspaceId, other.trackId, [shortMark])).toEqual([]);
    expect(
      await findShortMarkMatches(await createWorkspace("Other"), trackId, [shortMark]),
    ).toEqual([]);
    expect(await findShortMarkMatches(workspaceId, trackId, [])).toEqual([]);
  });
});

describe("mark plans", () => {
  const plan = { seconds: 90.5, sets: [[14.65, 33], [3]], outline: Uint8Array.of(0, 7, 255) };

  it("keep the first plan of a file, and one for each file of a track", async () => {
    const { workspaceId, trackId } = await createListenFixture();
    expect(await getMarkPlan(workspaceId, trackId, "upload-1")).toBeNull();
    const kept = await keepMarkPlan(workspaceId, "upload-1", { trackId, ...plan });
    expect(kept).toEqual({ trackId, ...plan });
    const late = { trackId, ...plan, sets: [[1]] };
    expect(await keepMarkPlan(workspaceId, "upload-1", late)).toEqual(kept);
    await keepMarkPlan(workspaceId, "upload-2", late);
    expect(await listMarkPlans(workspaceId)).toHaveLength(2);
    expect(await listMarkPlans(await createWorkspace("Other"))).toEqual([]);
  });

  it("belong to a track of the same workspace", async () => {
    const { trackId } = await createListenFixture();
    const other = await createWorkspace("Other");
    await expect(keepMarkPlan(other, "upload-1", { trackId, ...plan })).rejects.toThrow();
  });
});

describe("findMarkMatches", () => {
  it("names the person and track, with the first download it recorded", async () => {
    const fixture = await createListenFixture({ contactName: "Lena Okafor" });
    const { id, mark } = await ensureDownloadMark(
      fixture.workspaceId,
      { listenLinkId: fixture.linkId },
      fixture.trackId,
    );
    const random = "c887c2d03d223e65c30f4e50d8f96677";
    expect(await findMarkMatches(fixture.workspaceId, [random, mark])).toEqual([
      expect.objectContaining({
        recipientName: "Lena Okafor",
        trackTitle: "Night Drive",
        trackVersion: "Extended Mix",
        firstDownloadedAt: null,
      }),
    ]);

    const firstTime = new Date("2027-01-12T14:02:00Z");
    await recordMarkedDownload(fixture.workspaceId, id, firstTime);
    await recordMarkedDownload(fixture.workspaceId, id, new Date("2027-02-01T08:00:00Z"));
    const [match] = await findMarkMatches(fixture.workspaceId, [mark]);
    expect(match!.firstDownloadedAt).toEqual(firstTime);
  });

  it("finds nothing for another workspace's mark, a random one or none", async () => {
    const fixture = await createListenFixture();
    const { mark } = await ensureDownloadMark(
      fixture.workspaceId,
      { listenLinkId: fixture.linkId },
      fixture.trackId,
    );
    const other = await createWorkspace("Other");
    expect(await findMarkMatches(other, [mark])).toEqual([]);
    expect(await findMarkMatches(fixture.workspaceId, ["0".repeat(32)])).toEqual([]);
    expect(await findMarkMatches(fixture.workspaceId, [])).toEqual([]);
  });
});

describe("what removes a mark", () => {
  const marksOf = (linkId: string) =>
    db().select().from(downloadMark).where(eq(downloadMark.listenLinkId, linkId));

  it("goes with the link", async () => {
    const fixture = await createListenFixture();
    await ensureDownloadMark(
      fixture.workspaceId,
      { listenLinkId: fixture.linkId },
      fixture.trackId,
    );
    await db().delete(listenLink).where(eq(listenLink.id, fixture.linkId));
    expect(await marksOf(fixture.linkId)).toEqual([]);
  });

  it("goes when the contact is erased, although the anonymous link stays", async () => {
    const fixture = await createListenFixture();
    await ensureDownloadMark(
      fixture.workspaceId,
      { listenLinkId: fixture.linkId },
      fixture.trackId,
    );
    await memberHeaders(fixture.workspaceId);
    const [member] = await db()
      .select({ userId: workspaceMember.userId })
      .from(workspaceMember)
      .where(eq(workspaceMember.workspaceId, fixture.workspaceId));
    const [recipient] = await db()
      .select({ contactId: campaignRecipient.contactId })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.id, fixture.recipientId));
    expect(await eraseContact(fixture.workspaceId, recipient!.contactId!, member!.userId)).toBe(
      true,
    );
    expect(await marksOf(fixture.linkId)).toEqual([]);
    expect(
      await db().select().from(listenLink).where(eq(listenLink.id, fixture.linkId)),
    ).toHaveLength(1);
  });
});

describe("ensureWatermarkKey", () => {
  it("makes one encrypted key per workspace", async () => {
    const workspaceId = await createWorkspace();
    expect(await readWatermarkKey(workspaceId)).toBeNull();
    const keys = await Promise.all(
      Array.from({ length: 4 }, () => ensureWatermarkKey(workspaceId)),
    );
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(await ensureWatermarkKey(await createWorkspace())).not.toBe(keys[0]);

    const [row] = await db()
      .select({ stored: watermarkKey.keyEncrypted })
      .from(watermarkKey)
      .where(eq(watermarkKey.workspaceId, workspaceId));
    expect(usesCurrentKey(row!.stored)).toBe(true);
    expect(row!.stored).not.toContain(keys[0]!);
  });
});
