import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { decrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { trackAsset } from "@/server/db/schema";
import { artistProfileInputSchema } from "@/server/domain/artist-profile";
import { trackInputSchema } from "@/server/domain/tracks";
import { addTrackAssetFromLink } from "@/server/services/track-assets";
import { getArtistProfile, saveArtistProfile } from "./artist-profile";
import {
  deleteTrackAsset,
  insertTrackAsset,
  listTrackAssets,
  makePrimaryTrackAsset,
} from "./track-assets";
import {
  TRACKS_PAGE_SIZE,
  createTrack,
  getTrack,
  listTracks,
  setTrackArchived,
  updateTrack,
} from "./tracks";

const nightDrive = trackInputSchema.parse({ title: "Night Drive", bpm: "124" });
const dropboxUrl = "https://www.dropbox.com/scl/fi/abc/night-drive.wav?rlkey=secret-key&raw=1";

function dropboxAsset(purpose: "stream" | "download" = "stream") {
  return {
    kind: "dropbox" as const,
    purpose,
    url: dropboxUrl,
    display: "dropbox.com/…/night-drive.wav",
  };
}

describe("artist profile repository", () => {
  it("creates, updates and reads the profile of its own workspace only", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    expect(await getArtistProfile(workspaceA)).toBeNull();

    await saveArtistProfile(
      workspaceA,
      artistProfileInputSchema.parse({
        displayName: "Nova Lights",
        soundcloud: "https://soundcloud.com/nova-lights",
      }),
    );
    await saveArtistProfile(
      workspaceA,
      artistProfileInputSchema.parse({ displayName: "Nova Lights", signature: "— Nova" }),
    );
    expect(await getArtistProfile(workspaceA)).toEqual({
      displayName: "Nova Lights",
      bio: null,
      signature: "— Nova",
      links: {},
    });
    expect(await getArtistProfile(workspaceB)).toBeNull();
  });
});

describe("tracks repository", () => {
  it("shows a long list in pages, and finds a track on any of them", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace("B");
    await createTrack(other, trackInputSchema.parse({ title: "100% Night" }));
    const oldest = await createTrack(
      workspaceId,
      trackInputSchema.parse({ title: "100% Night", version: "Club Mix", artistDisplay: "Nova" }),
    );
    for (let index = 0; index < TRACKS_PAGE_SIZE; index += 1) {
      await createTrack(workspaceId, trackInputSchema.parse({ title: `Track ${index}` }));
    }
    const list = (options: { query?: string; page?: number }) =>
      listTracks(workspaceId, { archived: false, ...options });

    const first = await list({});
    const second = await list({ page: 2 });
    expect(first.pages).toMatchObject({ page: 1, pageCount: 2, total: TRACKS_PAGE_SIZE + 1 });
    expect(first.tracks).toHaveLength(TRACKS_PAGE_SIZE);
    expect(second.tracks.map((row) => row.id)).toEqual([oldest.id]);

    for (const query of ["club night", " NOVA ", "100%"]) {
      expect((await list({ query })).tracks.map((row) => row.id)).toEqual([oldest.id]);
    }
    // "%" and "_" are letters here, not wildcards.
    expect((await list({ query: "T_ack" })).tracks).toEqual([]);
    expect((await list({ query: "track", page: 9 })).pages).toMatchObject({ page: 1, total: 50 });
  });

  it("never reads, changes or archives another workspace's track", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const { id } = await createTrack(workspaceA, nightDrive);

    expect(await getTrack(workspaceB, id)).toBeNull();
    expect((await listTracks(workspaceB, { archived: false })).tracks).toEqual([]);
    expect(await updateTrack(workspaceB, id, trackInputSchema.parse({ title: "Stolen" }))).toBe(
      false,
    );
    expect(await setTrackArchived(workspaceB, id, true)).toBe(false);
    expect((await getTrack(workspaceA, id))?.title).toBe("Night Drive");
  });

  it("clears blank fields on update and moves tracks in and out of the archive", async () => {
    const workspaceId = await createWorkspace();
    const { id } = await createTrack(workspaceId, nightDrive);
    expect(
      await updateTrack(workspaceId, id, trackInputSchema.parse({ title: "Night Drive II" })),
    ).toBe(true);
    expect(await getTrack(workspaceId, id)).toMatchObject({ title: "Night Drive II", bpm: null });

    await setTrackArchived(workspaceId, id, true);
    expect((await listTracks(workspaceId, { archived: false })).tracks).toEqual([]);
    expect((await listTracks(workspaceId, { archived: true })).tracks.map((t) => t.id)).toEqual([
      id,
    ]);
    await setTrackArchived(workspaceId, id, false);
    expect((await listTracks(workspaceId, { archived: false })).tracks).toMatchObject([
      { id, title: "Night Drive II", assetCount: 0, archivedAt: null },
    ]);
  });
});

describe("track assets repository", () => {
  it("stores the URL encrypted and never returns it", async () => {
    const workspaceId = await createWorkspace();
    const { id: trackId } = await createTrack(workspaceId, nightDrive);
    const inserted = await insertTrackAsset(workspaceId, trackId, dropboxAsset());

    const [stored] = await db()
      .select({ url: trackAsset.urlEncrypted })
      .from(trackAsset)
      .where(eq(trackAsset.id, inserted!.id));
    expect(stored!.url).not.toContain("secret-key");
    expect(decrypt("asset-url", stored!.url)).toBe(dropboxUrl);

    const views = await listTrackAssets(workspaceId, trackId);
    expect(JSON.stringify(views)).not.toContain("secret-key");
    expect(views).toEqual([
      {
        id: inserted!.id,
        kind: "dropbox",
        purpose: "stream",
        display: "dropbox.com/…/night-drive.wav",
        isPrimary: true,
        lastCheckResult: null,
      },
    ]);
  });

  it("keeps exactly one primary stream asset through adds, switches and removals", async () => {
    const workspaceId = await createWorkspace();
    const { id: trackId } = await createTrack(workspaceId, nightDrive);
    const first = await insertTrackAsset(workspaceId, trackId, dropboxAsset());
    const second = await insertTrackAsset(workspaceId, trackId, dropboxAsset());
    const download = await insertTrackAsset(workspaceId, trackId, dropboxAsset("download"));
    const primaryIds = async () =>
      (await listTrackAssets(workspaceId, trackId)).filter((a) => a.isPrimary).map((a) => a.id);

    expect(await primaryIds()).toEqual([first!.id]);
    expect(await makePrimaryTrackAsset(workspaceId, download!.id)).toBe(false);
    expect(await makePrimaryTrackAsset(workspaceId, second!.id)).toBe(true);
    expect(await primaryIds()).toEqual([second!.id]);

    expect(await deleteTrackAsset(workspaceId, second!.id)).toEqual({ ok: true });
    expect(await primaryIds()).toEqual([first!.id]);
  });

  it("never touches another workspace's track or assets", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const { id: trackId } = await createTrack(workspaceA, nightDrive);
    const asset = await insertTrackAsset(workspaceA, trackId, dropboxAsset());

    expect(await insertTrackAsset(workspaceB, trackId, dropboxAsset())).toBeNull();
    expect(await listTrackAssets(workspaceB, trackId)).toEqual([]);
    expect(await makePrimaryTrackAsset(workspaceB, asset!.id)).toBe(false);
    expect(await deleteTrackAsset(workspaceB, asset!.id)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await listTrackAssets(workspaceA, trackId)).toHaveLength(1);
  });
});

describe("addTrackAssetFromLink", () => {
  it("stores a SoundCloud secret link with its resolved track id", async () => {
    const workspaceId = await createWorkspace();
    const { id: trackId } = await createTrack(workspaceId, nightDrive);
    const lookup = vi.fn().mockResolvedValue({ ok: true, trackId: "123456789" });

    const result = await addTrackAssetFromLink(
      workspaceId,
      trackId,
      { url: "https://soundcloud.com/nova-lights/night-drive/s-AbC123?si=x", purpose: "stream" },
      lookup,
    );
    expect(result).toEqual({ ok: true });
    expect(lookup).toHaveBeenCalledWith("https://soundcloud.com/nova-lights/night-drive/s-AbC123");
    const [row] = await db()
      .select({ kind: trackAsset.kind, soundcloudTrackId: trackAsset.soundcloudTrackId })
      .from(trackAsset)
      .where(eq(trackAsset.trackId, trackId));
    expect(row).toEqual({ kind: "soundcloud_secret", soundcloudTrackId: "123456789" });
  });

  it("stops before saving when the link, purpose or lookup fails", async () => {
    const workspaceId = await createWorkspace();
    const { id: trackId } = await createTrack(workspaceId, nightDrive);
    const notFound = vi.fn().mockResolvedValue({ ok: false, error: "soundcloud_not_found" });

    expect(
      await addTrackAssetFromLink(workspaceId, trackId, {
        url: "https://example.com/a.wav",
        purpose: "stream",
      }),
    ).toEqual({ ok: false, error: "unsupported_link" });
    expect(
      await addTrackAssetFromLink(
        workspaceId,
        trackId,
        { url: "https://soundcloud.com/nova-lights/night-drive", purpose: "download" },
        notFound,
      ),
    ).toEqual({ ok: false, error: "soundcloud_download" });
    expect(
      await addTrackAssetFromLink(
        workspaceId,
        trackId,
        { url: "https://soundcloud.com/nova-lights/night-drive", purpose: "stream" },
        notFound,
      ),
    ).toEqual({ ok: false, error: "soundcloud_not_found" });
    expect(await listTrackAssets(workspaceId, trackId)).toEqual([]);
  });
});
