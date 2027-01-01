import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { artistPage, artistPicture, artistProfile, user } from "@/server/db/schema";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import { claimAddress } from "@/server/repositories/artist-pages";
import { findArtistPageCard } from "./artist-page-card";

const mode = vi.hoisted(() => ({ now: "open" as ArtistPageMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), ARTIST_PAGES: mode.now }) };
});
// Drawn for real in artist-page-card.test.ts.
const drawn = vi.hoisted(() => ({ count: 0 }));
vi.mock("next/og", async () => {
  const { default: sharp } = await import("sharp");
  const picture = await sharp({
    create: { width: 1200, height: 630, channels: 3, background: "#000000" },
  })
    .png()
    .toBuffer();
  class ImageResponse extends Response {
    constructor() {
      drawn.count++;
      super(new Uint8Array(picture));
    }
  }
  return { ImageResponse };
});
beforeEach(() => {
  mode.now = "open";
  drawn.count = 0;
});

async function createPage() {
  const artist = await createArtist();
  const address = `a${randomUUID().slice(0, 12)}`;
  await claimAddress(artist.workspaceId, address, new Date());
  const change = (values: Partial<typeof artistPage.$inferInsert>) =>
    db().update(artistPage).set(values).where(eq(artistPage.workspaceId, artist.workspaceId));
  await change({ isOn: true, wasOn: true });
  return { ...artist, address, change };
}

describe("findArtistPageCard", () => {
  it("draws once, and again only when something on it has changed", async () => {
    const { workspaceId, address, change } = await createPage();
    const [first, second] = await Promise.all([
      findArtistPageCard(address),
      findArtistPageCard(address),
    ]);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(drawn.count).toBe(1);

    await change({ accent: "#63e0c4" });
    await findArtistPageCard(address);
    await db()
      .insert(artistProfile)
      .values({ workspaceId, displayName: "Low Tide" })
      .onConflictDoUpdate({
        target: artistProfile.workspaceId,
        set: { displayName: "Low Tide" },
      });
    await findArtistPageCard(address);
    await findArtistPageCard(address);
    expect(drawn.count).toBe(3);
  });

  it("is gone with the page, for every reason", async () => {
    const { userId, address, change } = await createPage();
    expect(await findArtistPageCard(address)).not.toBeNull();
    await change({ isOn: false });
    expect(await findArtistPageCard(address)).toBeNull();
    await change({ isOn: true, takenDownAt: new Date(), takenDownReason: "Not your name." });
    expect(await findArtistPageCard(address)).toBeNull();
    await change({ takenDownAt: null, takenDownReason: null });
    expect(await findArtistPageCard(address)).not.toBeNull();
    mode.now = "testers";
    expect(await findArtistPageCard(address)).toBeNull();
    mode.now = "open";
    await db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, userId));
    expect(await findArtistPageCard(address)).toBeNull();
    expect(await findArtistPageCard("nobody-has-this-one")).toBeNull();
  });

  it("does without a photo that is not there any more", async () => {
    const { workspaceId, address } = await createPage();
    await db()
      .insert(artistPicture)
      .values({
        workspaceId,
        publicId: randomUUID().slice(0, 22),
        storageKey: `${workspaceId}/${randomUUID()}.webp`,
        contentType: "image/webp",
        sizeBytes: 10,
      });
    expect(await findArtistPageCard(address)).not.toBeNull();
  });
});
