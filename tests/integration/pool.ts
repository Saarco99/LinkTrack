import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { quietWav } from "@tests/support/fake-marking";
import { db } from "@/server/db/client";
import { artistProfile, trackAudio, user, workspaceMember } from "@/server/db/schema";
import { saveListenerProfile } from "@/server/services/listeners";
import { feedOrder, feedTracks, type FeedView } from "@/server/services/pool-feed";
import { agreeToPromise } from "@/server/services/pool-sound";
import { newStorageKey, writeUpload } from "@/server/storage/uploads";
import { createTrack, createWorkspace } from "./fixtures";

/** Stands for the lighter copy that listeners get. */
export const POOL_FILE = Buffer.from("ID3 made-up bytes of a lighter copy");

/** An artist's account with its own workspace. */
export async function createArtist(email = `artist-${randomUUID()}@example.com`) {
  const workspaceId = await createWorkspace("Account name");
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, emailVerified: true })
    .returning({ id: user.id });
  await db().insert(workspaceMember).values({ workspaceId, userId: owner!.id, role: "owner" });
  await db().insert(artistProfile).values({ workspaceId, displayName: "Nova Lights" });
  return { workspaceId, userId: owner!.id };
}

export async function createListener() {
  const [row] = await db()
    .insert(user)
    .values({ name: "Mara Voss", email: `mara-${randomUUID()}@example.com`, emailVerified: true })
    .returning({ id: user.id });
  await saveListenerProfile(row!.id, { publicName: "Mara", role: "dj", genres: ["techno"] });
  return row!.id;
}

/** A listener who may hear full tracks: not new any more, and they gave the promise. */
export async function createRegular() {
  const userId = await createListener();
  await openFullTracks(userId);
  return userId;
}

/** Their first day is over, and they gave the promise. */
export async function openFullTracks(userId: string): Promise<void> {
  await db()
    .update(user)
    .set({ createdAt: sql`now() - interval '3 days'` })
    .where(eq(user.id, userId));
  await agreeToPromise(userId);
}

/** What is in the pool now, for somebody who has heard nothing of it. */
export async function inTheFeed(view: Partial<FeedView> = {}) {
  const stranger = randomUUID();
  const { entryIds } = await feedOrder(stranger, { order: "new", genres: null, ...view });
  return feedTracks(stranger, entryIds);
}

/** A track with a WAV upload, and the lighter copy that listeners get. */
export async function createUploaded(
  workspaceId: string,
  title = "Night Drive",
  copy: Buffer | null = POOL_FILE,
) {
  const trackId = await createTrack(workspaceId, title);
  const write = async (extension: "wav" | "mp3", bytes: Buffer) => {
    const written = await writeUpload(new Blob([new Uint8Array(bytes)]).stream(), {
      maxBytes: 10_000_000,
      keyFor: () => newStorageKey(workspaceId, extension),
    });
    if (!written.ok) throw new Error("the file was not written");
    return written.key;
  };
  await db()
    .insert(trackAudio)
    .values({
      workspaceId,
      trackId,
      storageKey: await write("wav", Buffer.from(quietWav())),
      originalName: "master.wav",
      contentType: "audio/wav",
      sizeBytes: 100,
      ...(copy ? { streamKey: await write("mp3", copy), streamSizeBytes: copy.length } : {}),
    });
  return trackId;
}
