import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createContact,
  createPlayableTrack,
  createRelease,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  artistProfile,
  contact,
  track,
  trackAsset,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { optOutSenderName } from "@/server/services/opt-out";
import { createOwnedWorkspace } from "@/server/services/workspaces";
import { getArtistProfile } from "./artist-profile";
import {
  addRecipients,
  approveMessages,
  createCampaign,
  listTrackChoices,
  saveCampaignTemplate,
} from "./campaigns";
import { getHomeSummary } from "./home";
import { getListenPageContent } from "./listen-links";
import { listReleaseChoices, listSilentTracks } from "./releases";

async function createOwner(name = "Nova Lights"): Promise<string> {
  const [owner] = await db()
    .insert(user)
    .values({ name, email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  return owner.id;
}

async function addUpload(workspaceId: string, trackId: string): Promise<void> {
  await db()
    .insert(trackAudio)
    .values({
      workspaceId,
      trackId,
      storageKey: `${workspaceId}/${trackId}.wav`,
      originalName: "track.wav",
      contentType: "audio/wav",
      sizeBytes: 1024,
    });
}

/** A campaign by hand to one person, written and waiting for approval. */
async function written(
  workspaceId: string,
  userId: string,
  subject: { trackId: string } | { releaseId: string },
): Promise<string> {
  const created = await createCampaign(
    workspaceId,
    {
      name: "Promo",
      ...subject,
      channelAccountId: null,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    userId,
  );
  if (!created.ok) throw new Error(created.field);
  const contactId = await createContact(workspaceId);
  const soundcloudUrl = `https://soundcloud.com/mara-${contactId.slice(0, 8)}`;
  await db()
    .update(contact)
    .set({ soundcloudUrl, soundcloudUrlNormalized: soundcloudUrl })
    .where(eq(contact.id, contactId));
  await addRecipients(workspaceId, created.id, [contactId], userId);
  await saveCampaignTemplate(workspaceId, created.id, {
    subject: "New one",
    body: "Hi {{first_name}}, {{track_title}}: {{listen_link}}",
  });
  return created.id;
}

async function artist() {
  const workspaceId = await createWorkspace();
  const userId = await createOwner();
  await db().insert(workspaceMember).values({ workspaceId, userId, role: "owner" });
  return { workspaceId, userId };
}

describe("a track with nothing to play", () => {
  it("is found on the releases offered for a new campaign", async () => {
    const { workspaceId } = await artist();
    const night = await createPlayableTrack(workspaceId, "Night Drive");
    const silent = await createTrack(workspaceId, "Slow Tide");
    await createRelease(workspaceId, [night], "Harbour");
    await createRelease(workspaceId, [night, silent], "Tides");
    expect(await listReleaseChoices(workspaceId)).toMatchObject([
      { title: "Harbour", ready: true },
      { title: "Tides", ready: false },
    ]);
  });

  it("is not approved until it has audio, and an uploaded file is enough", async () => {
    const { workspaceId, userId } = await artist();
    const trackId = await createTrack(workspaceId, "Glass Harbour");
    const campaignId = await written(workspaceId, userId, { trackId });

    expect(await listSilentTracks(workspaceId, campaignId)).toEqual([
      { id: trackId, title: "Glass Harbour", version: null },
    ]);
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
    expect(await listTrackChoices(workspaceId)).toMatchObject([{ id: trackId, ready: false }]);
    expect(await getHomeSummary(workspaceId)).toMatchObject({ realTracks: 1, readyTracks: 0 });

    await addUpload(workspaceId, trackId);
    expect(await listSilentTracks(workspaceId, campaignId)).toEqual([]);
    expect(await listTrackChoices(workspaceId)).toMatchObject([{ id: trackId, ready: true }]);
    expect(await getHomeSummary(workspaceId)).toMatchObject({ realTracks: 1, readyTracks: 1 });
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
  });

  it("does not count an upload whose copy for listeners could not be made", async () => {
    const { workspaceId } = await artist();
    const trackId = await createTrack(workspaceId, "Glass Harbour");
    await addUpload(workspaceId, trackId);
    const change = (values: Partial<typeof trackAudio.$inferInsert>) =>
      db().update(trackAudio).set(values).where(eq(trackAudio.trackId, trackId));
    const ready = async () => (await listTrackChoices(workspaceId))[0]?.ready;

    for (const contentType of ["audio/aiff", "audio/flac", "audio/wav"]) {
      // While its copy is being made it counts.
      await change({ contentType, streamFailedAt: null });
      expect(await ready()).toBe(true);
      await change({ streamFailedAt: new Date() });
      expect(await ready()).toBe(false);
    }
    // An MP3 plays without a copy.
    await change({ contentType: "audio/mpeg" });
    expect(await ready()).toBe(true);
  });

  it("does not count a file that is only for downloads", async () => {
    const { workspaceId, userId } = await artist();
    const trackId = await createTrack(workspaceId);
    await db()
      .insert(trackAsset)
      .values({
        workspaceId,
        trackId,
        kind: "dropbox",
        purpose: "download",
        urlEncrypted: encrypt("asset-url", "https://www.dropbox.com/scl/fi/example/file.wav"),
        urlDisplay: "dropbox.com/…/file.wav",
        isPrimary: true,
      });
    const campaignId = await written(workspaceId, userId, { trackId });
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
    expect(await listTrackChoices(workspaceId)).toMatchObject([{ ready: false }]);
  });

  it("names the silent tracks of a release, in the order they play", async () => {
    const { workspaceId, userId } = await artist();
    const first = await createTrack(workspaceId, "Slow Tide");
    const second = await createPlayableTrack(workspaceId, "Night Drive");
    const third = await createTrack(workspaceId, "Anchor");
    const releaseId = await createRelease(workspaceId, [first, second, third]);
    const campaignId = await written(workspaceId, userId, { releaseId });
    expect((await listSilentTracks(workspaceId, campaignId)).map(({ title }) => title)).toEqual([
      "Slow Tide",
      "Anchor",
    ]);
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });

    await addUpload(workspaceId, first);
    await addUpload(workspaceId, third);
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
  });

  it("may still be sent once it is out: its page leads to the shops", async () => {
    const { workspaceId, userId } = await artist();
    const trackId = await createTrack(workspaceId);
    await db()
      .update(track)
      .set({ releasedAt: new Date(), releaseDaySetAt: new Date(), status: "released" })
      .where(eq(track.id, trackId));
    const campaignId = await written(workspaceId, userId, { trackId });
    expect(await listSilentTracks(workspaceId, campaignId)).toEqual([]);
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
  });

  it("is not seen from another workspace", async () => {
    const { workspaceId, userId } = await artist();
    const campaignId = await written(workspaceId, userId, {
      trackId: await createTrack(workspaceId),
    });
    expect(await listSilentTracks(await createWorkspace(), campaignId)).toEqual([]);
  });
});

describe("the artist's name", () => {
  it("is the one given at sign-up until the profile says otherwise", async () => {
    const userId = await createOwner("  Nova Lights ");
    const { id: workspaceId } = await createOwnedWorkspace({ userId, userName: "  Nova Lights " });
    expect(await getArtistProfile(workspaceId)).toMatchObject({ displayName: "Nova Lights" });

    const { linkId, token } = await createListenFixture({ workspaceId });
    expect(await getListenPageContent(workspaceId, linkId)).toMatchObject({
      artistName: "Nova Lights",
      profileName: "Nova Lights",
    });
    expect(await optOutSenderName(token)).toBe("Nova Lights");
  });

  it("is given to artists who signed up before that, and keeps a saved one", async () => {
    const migration = await readFile("src/server/db/migrations/0063_artist_names.sql", "utf8");
    const unnamed = await artist();
    const named = await artist();
    await db()
      .insert(artistProfile)
      .values({ workspaceId: named.workspaceId, displayName: "Harbour Kid" });
    // Rolled back: the other tests' artists stay as they are.
    const names = await db()
      .transaction(async (tx) => {
        await tx.execute(sql.raw(migration));
        const read = async (workspaceId: string) =>
          (
            await tx
              .select({ name: artistProfile.displayName })
              .from(artistProfile)
              .where(eq(artistProfile.workspaceId, workspaceId))
          ).map(({ name }) => name);
        throw new RolledBack([
          ...(await read(unnamed.workspaceId)),
          ...(await read(named.workspaceId)),
        ]);
      })
      .catch((error: unknown) => {
        if (error instanceof RolledBack) return error.names;
        throw error;
      });
    expect(names).toEqual(["Nova Lights", "Harbour Kid"]);
  });
});

class RolledBack extends Error {
  constructor(readonly names: string[]) {
    super("rolled back");
  }
}
