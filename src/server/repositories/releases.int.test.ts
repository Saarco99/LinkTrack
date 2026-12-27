import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createRelease as releaseFixture,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { createListenFixture, createReleaseFixture } from "@tests/integration/listening-fixtures";
import { db } from "@/server/db/client";
import { track } from "@/server/db/schema";
import {
  countReleaseLinks,
  createRelease,
  getRelease,
  listReleaseChoices,
  listReleases,
  listTracksForRelease,
  setReleaseArchived,
  updateRelease,
} from "./releases";

async function workspaceWithTracks(...titles: string[]) {
  const workspaceId = await createWorkspace();
  const trackIds: string[] = [];
  for (const title of titles) trackIds.push(await createTrack(workspaceId, title));
  return { workspaceId, trackIds };
}

const titlesOf = async (workspaceId: string, releaseId: string) =>
  (await getRelease(workspaceId, releaseId))?.tracks.map((row) => row.title);

describe("releases", () => {
  it("keeps the chosen order, through a reorder and a change of tracks", async () => {
    const { workspaceId, trackIds } = await workspaceWithTracks("One", "Two", "Three");
    const [one = "", two = "", three = ""] = trackIds;
    const created = await createRelease(workspaceId, { title: "Tides", trackIds: [two, one] });
    if (!created.ok) throw new Error("not created");
    expect(await titlesOf(workspaceId, created.id)).toEqual(["Two", "One"]);

    const saved = { title: "Tides EP", trackIds: [three, one, two] };
    expect(await updateRelease(workspaceId, created.id, saved)).toEqual({
      ok: true,
      id: created.id,
    });
    expect(await titlesOf(workspaceId, created.id)).toEqual(["Three", "One", "Two"]);
    expect(await listReleases(workspaceId, { archived: false })).toMatchObject([
      { title: "Tides EP", tracks: 3 },
    ]);
  });

  it("lets a track be in several releases and leaves it as it is in the library", async () => {
    const { workspaceId, trackIds } = await workspaceWithTracks("One", "Two");
    const before = await db().select().from(track).where(eq(track.workspaceId, workspaceId));
    for (const title of ["First", "Second"]) {
      expect((await createRelease(workspaceId, { title, trackIds })).ok).toBe(true);
    }
    expect(await db().select().from(track).where(eq(track.workspaceId, workspaceId))).toEqual(
      before,
    );
  });

  it("refuses another workspace's track, the sample and an archived track", async () => {
    const { workspaceId, trackIds } = await workspaceWithTracks("One", "Two", "Three");
    const [one = "", two = "", three = ""] = trackIds;
    const foreign = await createTrack(await createWorkspace("Other"), "Foreign");
    const attempt = (second: string) =>
      createRelease(workspaceId, { title: "Tides", trackIds: [one, second] });
    const refused = { ok: false, error: "track_unavailable" };
    expect(await attempt(foreign)).toEqual(refused);

    await db().update(track).set({ isSample: true }).where(eq(track.id, two));
    expect(await attempt(two)).toEqual(refused);
    expect((await listTracksForRelease(workspaceId)).map((row) => row.title)).toEqual([
      "One",
      "Three",
    ]);

    const created = await attempt(three);
    if (!created.ok) throw new Error("not created");
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, three));
    expect(await attempt(three)).toEqual(refused);
    // A track archived later stays in the releases that already have it.
    const reordered = { title: "Tides", trackIds: [three, one] };
    expect((await updateRelease(workspaceId, created.id, reordered)).ok).toBe(true);
    expect((await getRelease(workspaceId, created.id))?.tracks[0]).toMatchObject({
      title: "Three",
      isArchived: true,
    });
  });

  it("never shows or changes another workspace's release", async () => {
    const { workspaceId, trackIds } = await workspaceWithTracks("One", "Two");
    const releaseId = await releaseFixture(workspaceId, trackIds);
    const other = await createWorkspace("Other");
    expect(await getRelease(other, releaseId)).toBeNull();
    expect(await setReleaseArchived(other, releaseId, true)).toBe(false);
    expect(await updateRelease(other, releaseId, { title: "Taken", trackIds })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await listReleases(other, { archived: false })).toEqual([]);
  });

  it("offers a release for new campaigns until it is archived", async () => {
    const { workspaceId, trackIds } = await workspaceWithTracks("One", "Two");
    const releaseId = await releaseFixture(workspaceId, trackIds, "Tides");
    expect(await listReleaseChoices(workspaceId)).toEqual([
      { id: releaseId, title: "Tides", tracks: 2, ready: false },
    ]);
    await setReleaseArchived(workspaceId, releaseId, true);
    expect(await listReleaseChoices(workspaceId)).toEqual([]);
    expect(await listReleases(workspaceId, { archived: true })).toHaveLength(1);
    await setReleaseArchived(workspaceId, releaseId, false);
    expect(await listReleaseChoices(workspaceId)).toHaveLength(1);
  });

  it("counts the people whose open link shows the release", async () => {
    const { workspaceId, releaseId } = await createReleaseFixture();
    expect(await countReleaseLinks(workspaceId, releaseId)).toBe(1);
    expect(await countReleaseLinks(await createWorkspace(), releaseId)).toBe(0);
  });

  it("counts a person with two links once, and leaves out links that no longer open", async () => {
    const first = await createReleaseFixture();
    const { workspaceId, releaseId, trackId, campaignId, contactId } = first;
    // The same person on a copy of the campaign: a second link, one person.
    await createListenFixture({ workspaceId, releaseId, reuse: { trackId, contactId } });
    for (const state of ["expired", "revoked"] as const) {
      await createListenFixture({ workspaceId, releaseId, state, reuse: { trackId, campaignId } });
    }
    expect(await countReleaseLinks(workspaceId, releaseId)).toBe(1);
    await createListenFixture({ workspaceId, releaseId, reuse: { trackId, campaignId } });
    expect(await countReleaseLinks(workspaceId, releaseId)).toBe(2);
  });
});
