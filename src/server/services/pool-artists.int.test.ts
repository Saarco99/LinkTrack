import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { artistPicture, poolBlock, poolEntry, track } from "@/server/db/schema";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { putInPool, takeOutOfPool } from "./pool";
import { artistBehind, poolProfile, showProfileInPool } from "./pool-artists";
import { feedTracks, hideTrack } from "./pool-feed";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

type Artist = Awaited<ReturnType<typeof createArtist>>;

/** `hoursAgo` also keeps the order of two tracks apart. */
async function putIn(
  artist: Artist,
  title: string,
  { as = null, hoursAgo = 1 }: { as?: string | null; hoursAgo?: number } = {},
) {
  const trackId = await createUploaded(artist.workspaceId, title);
  await db().update(track).set({ artistDisplay: as }).where(eq(track.id, trackId));
  const put = await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  expect(put).toMatchObject({ ok: true });
  const [entry] = await db()
    .update(poolEntry)
    .set({ startsAt: sql`now() - make_interval(hours => ${hoursAgo})` })
    .where(eq(poolEntry.trackId, trackId))
    .returning({ id: poolEntry.id });
  return { trackId, entryId: entry!.id };
}

async function createShownArtist() {
  const artist = await createArtist();
  expect(await showProfileInPool(artist.workspaceId, true)).toBe(true);
  return artist;
}

const opens = async (userId: string, entryId: string) =>
  (await feedTracks(userId, [entryId]))[0]?.hasProfile;
const others = async (userId: string, entryId: string) =>
  (await artistBehind(userId, entryId))?.tracks.map((one) => one.title);

it("shows nothing of an artist who did not turn it on, and nothing any more once it is off", async () => {
  const [artist, mara] = [await createArtist(), await createListener()];
  const { entryId } = await putIn(artist, "Night Drive");
  expect(await opens(mara, entryId)).toBe(false);
  expect(await artistBehind(mara, entryId)).toBeNull();

  await showProfileInPool(artist.workspaceId, true);
  expect(await opens(mara, entryId)).toBe(true);
  expect(await artistBehind(mara, entryId)).toMatchObject({ name: "Nova Lights" });

  await showProfileInPool(artist.workspaceId, false);
  expect(await opens(mara, entryId)).toBe(false);
  expect(await artistBehind(mara, entryId)).toBeNull();
});

it("gives the picture, the words and the links, and never the signature or an id of the artist", async () => {
  const [artist, mara] = [await createShownArtist(), await createListener()];
  await saveArtistProfile(artist.workspaceId, {
    displayName: "Nova Lights",
    bio: "Techno from a small room.",
    signature: "Nova, +00 000 000",
    links: { soundcloud: "https://soundcloud.com/nova-lights-example" },
  });
  await db()
    .insert(artistPicture)
    .values({
      workspaceId: artist.workspaceId,
      publicId: `picture-${artist.workspaceId}`,
      storageKey: `${artist.workspaceId}/${randomUUID()}.webp`,
      contentType: "image/webp",
      sizeBytes: 10,
    });
  const { entryId } = await putIn(artist, "Night Drive");
  const other = await putIn(artist, "Low Tide");
  // Saving the profile did not turn it off.
  expect(await artistBehind(mara, entryId)).toEqual({
    name: "Nova Lights",
    bio: "Techno from a small room.",
    links: [{ name: "soundcloud", url: "https://soundcloud.com/nova-lights-example" }],
    pictureId: `picture-${artist.workspaceId}`,
    tracks: [
      {
        entryId: other.entryId,
        title: "Low Tide",
        version: null,
        bpm: null,
        musicalKey: null,
        hasArtwork: false,
      },
    ],
  });
});

it("lists the other tracks that this listener can hear now, the newest first", async () => {
  const artist = await createShownArtist();
  const [mara, jo] = [await createListener(), await createListener()];
  const here = await putIn(artist, "Here", { hoursAgo: 1 });
  const old = await putIn(artist, "Old", { hoursAgo: 9 });
  await putIn(artist, "New", { hoursAgo: 2 });
  await putIn(await createShownArtist(), "Of somebody else");
  // Never in the pool.
  await createUploaded(artist.workspaceId, "Secret");
  expect(await others(mara, here.entryId)).toEqual(["New", "Old"]);

  // "Not for me" is for one listener alone.
  await hideTrack(mara, old.entryId);
  expect(await others(mara, here.entryId)).toEqual(["New"]);
  expect(await others(jo, here.entryId)).toEqual(["New", "Old"]);

  await takeOutOfPool(artist.workspaceId, old.trackId);
  expect(await others(jo, here.entryId)).toEqual(["New"]);
  // The track they come from has left as well.
  await takeOutOfPool(artist.workspaceId, here.trackId);
  expect(await artistBehind(jo, here.entryId)).toBeNull();
});

it("does not connect a track under another name with the profile, in either direction", async () => {
  const [artist, mara] = [await createShownArtist(), await createListener()];
  const plain = await putIn(artist, "Plain", { hoursAgo: 1 });
  const same = await putIn(artist, "Same", { as: " nova lights ", hoursAgo: 2 });
  const alias = await putIn(artist, "Alias", { as: "Ghost Example", hoursAgo: 3 });
  const both = await putIn(artist, "Both", { as: "Nova Lights & Avery Bloom", hoursAgo: 4 });
  expect(await others(mara, plain.entryId)).toEqual(["Same"]);
  expect(await others(mara, same.entryId)).toEqual(["Plain"]);
  for (const { entryId } of [alias, both]) {
    expect(await opens(mara, entryId)).toBe(false);
    expect(await artistBehind(mara, entryId)).toBeNull();
  }
  // The artist reads the same rule in the preview.
  expect((await poolProfile(artist.workspaceId))?.tracks.map((one) => one.title)).toEqual([
    "Plain",
    "Same",
  ]);
});

it("shows nothing of an artist who may not use the pool", async () => {
  const [artist, mara] = [await createShownArtist(), await createListener()];
  const { entryId } = await putIn(artist, "Night Drive");
  await db().insert(poolBlock).values({ userId: artist.userId, reason: "A made-up reason" });
  expect(await artistBehind(mara, entryId)).toBeNull();
  expect(await artistBehind(mara, randomUUID())).toBeNull();
});

it("shows the artist what listeners will see, before it is on", async () => {
  const artist = await createArtist();
  await putIn(artist, "Night Drive");
  const before = await poolProfile(artist.workspaceId);
  expect(before).toMatchObject({ isShown: false, name: "Nova Lights" });
  expect(before?.tracks.map((one) => one.title)).toEqual(["Night Drive"]);
  await showProfileInPool(artist.workspaceId, true);
  expect(await poolProfile(artist.workspaceId)).toEqual({ ...before, isShown: true });
});

it("needs a saved profile", async () => {
  const workspaceId = await createWorkspace("Account name");
  expect(await showProfileInPool(workspaceId, true)).toBe(false);
  expect(await poolProfile(workspaceId)).toBeNull();
});
