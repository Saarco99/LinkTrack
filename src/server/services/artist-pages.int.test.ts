import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { createTrack } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  artistPage,
  artistPagePart,
  artistPicture,
  artistProfile,
  track,
  trackReleaseLink,
  user,
  workspace,
} from "@/server/db/schema";
import {
  claimAddress,
  deleteExpiredAddresses,
  isAddressFree,
} from "@/server/repositories/artist-pages";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import { artistPagePicture, askForBooking, findArtistPage } from "./artist-pages";

const mode = vi.hoisted(() => ({ now: "open" as ArtistPageMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), ARTIST_PAGES: mode.now }) };
});
beforeEach(() => {
  mode.now = "open";
});

const now = new Date("2026-06-01T12:00:00Z");
const daysLater = (days: number) => new Date(now.getTime() + days * 86_400_000);
const freshAddress = () => `a${randomUUID().slice(0, 12)}`;

type NewPart = Omit<typeof artistPagePart.$inferInsert, "workspaceId" | "position">;
async function createPage(parts: NewPart[] = []) {
  const artist = await createArtist();
  const { workspaceId } = artist;
  const address = freshAddress();
  expect(await claimAddress(workspaceId, address, now)).toBe("ok");
  await turnOn(workspaceId);
  const ids = await addParts(workspaceId, parts);
  return { ...artist, address, ids };
}
const turnOn = (workspaceId: string) =>
  db()
    .update(artistPage)
    .set({ isOn: true, wasOn: true })
    .where(eq(artistPage.workspaceId, workspaceId));
async function addParts(workspaceId: string, parts: NewPart[]) {
  if (parts.length === 0) return [];
  const rows = await db()
    .insert(artistPagePart)
    .values(parts.map((part, position) => ({ ...part, workspaceId, position })))
    .returning({ id: artistPagePart.id });
  return rows.map((row) => row.id);
}
async function pageOf(address: string, at = now) {
  const page = await findArtistPage(address, at);
  if (page?.kind !== "page") throw new Error("no page");
  return page;
}

describe("an address", () => {
  it("goes to one of two people who want it at the same moment", async () => {
    const [a, b] = await Promise.all([createArtist(), createArtist()]);
    const address = freshAddress();
    const results = await Promise.all([
      claimAddress(a.workspaceId, address, now),
      claimAddress(b.workspaceId, address, now),
    ]);
    expect(results.sort()).toEqual(["ok", "taken"]);
  });

  it("can be claimed again by its page, also twice at once", async () => {
    const { workspaceId, address } = await createPage();
    expect(await Promise.all([1, 2].map(() => claimAddress(workspaceId, address, now)))).toEqual([
      "ok",
      "ok",
    ]);
  });

  it("leads to the new one for 90 days, and nobody else can take it", async () => {
    const { workspaceId, address } = await createPage();
    const other = await createArtist();
    const next = freshAddress();
    expect(await claimAddress(workspaceId, next, now)).toBe("ok");
    expect(await findArtistPage(address, daysLater(89))).toEqual({ kind: "moved", address: next });
    expect(await isAddressFree(other.workspaceId, address, daysLater(89))).toBe(false);
    expect(await claimAddress(other.workspaceId, address, daysLater(89))).toBe("taken");
    // A refused one changes nothing.
    expect(await isAddressFree(workspaceId, address, daysLater(89))).toBe(true);

    expect(await findArtistPage(address, daysLater(91))).toBeNull();
    expect(await isAddressFree(other.workspaceId, address, daysLater(91))).toBe(true);
    expect(await claimAddress(other.workspaceId, address, daysLater(91))).toBe("ok");
    expect((await pageOf(next, daysLater(91))).view.address).toBe(next);
  });

  it("can be taken back by its page", async () => {
    const { workspaceId, address } = await createPage();
    const next = freshAddress();
    await claimAddress(workspaceId, next, now);
    expect(await claimAddress(workspaceId, address, daysLater(1))).toBe("ok");
    expect((await pageOf(address)).view.address).toBe(address);
    expect(await findArtistPage(next, daysLater(2))).toEqual({ kind: "moved", address });
  });

  it("is kept with a few others only, so that nobody collects names", async () => {
    const { workspaceId } = await createPage();
    for (let count = 2; count <= 5; count++) {
      expect(await claimAddress(workspaceId, freshAddress(), now)).toBe("ok");
    }
    expect(await claimAddress(workspaceId, freshAddress(), now)).toBe("tooMany");
    expect(await claimAddress(workspaceId, freshAddress(), daysLater(91))).toBe("ok");
  });

  it("is free at once when the page was never on", async () => {
    const { workspaceId } = await createArtist();
    const other = await createArtist();
    const first = freshAddress();
    await claimAddress(workspaceId, first, now);
    await claimAddress(workspaceId, freshAddress(), now);
    expect(await claimAddress(other.workspaceId, first, now)).toBe("ok");
  });

  it("is forgotten when it leads nowhere any more", async () => {
    const { workspaceId, address } = await createPage();
    await claimAddress(workspaceId, freshAddress(), now);
    await deleteExpiredAddresses(daysLater(91));
    expect(await findArtistPage(address, now)).toBeNull();
  });
});

describe("who sees a page", () => {
  it("gives the same answer for every page that is not there", async () => {
    const { workspaceId, address } = await createPage();
    expect(await findArtistPage(freshAddress(), now)).toBeNull();
    expect(await findArtistPage("No Such/Name%", now)).toBeNull();
    await db()
      .update(artistPage)
      .set({ isOn: false })
      .where(eq(artistPage.workspaceId, workspaceId));
    expect(await findArtistPage(address, now)).toBeNull();
  });

  it("is nobody while the setting is off", async () => {
    const { address } = await createPage();
    mode.now = "off";
    expect(await findArtistPage(address, now)).toBeNull();
  });

  it("is everybody for an admin's page in the mode for testers, and no search engine", async () => {
    const { address, userId } = await createPage();
    expect((await pageOf(address)).listed).toBe(true);
    mode.now = "testers";
    expect(await findArtistPage(address, now)).toBeNull();
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, userId));
    expect((await pageOf(address)).listed).toBe(false);
  });

  it("is nobody when the artist's account is suspended", async () => {
    const { address, userId } = await createPage();
    await db().update(user).set({ suspendedAt: now }).where(eq(user.id, userId));
    expect(await findArtistPage(address, now)).toBeNull();
  });
});

describe("what is on a page", () => {
  it("comes from the artist's profile", async () => {
    const { address, workspaceId } = await createPage();
    expect((await pageOf(address)).view).toMatchObject({
      name: "Nova Lights",
      line: null,
      picture: null,
      look: "classic",
      parts: [],
    });
    await db()
      .update(artistProfile)
      .set({ bio: "Late trains.", links: { soundcloud: "https://soundcloud.com/linktrack-seed" } })
      .where(eq(artistProfile.workspaceId, workspaceId));
    const publicId = randomUUID().replaceAll("-", "").slice(0, 22);
    await db()
      .insert(artistPicture)
      .values({
        workspaceId,
        publicId,
        storageKey: `${workspaceId}/me.webp`,
        contentType: "image/webp",
        sizeBytes: 5,
      });
    expect((await pageOf(address)).view).toMatchObject({
      line: "Late trains.",
      picture: `/artist-picture/${publicId}`,
      profiles: [{ name: "soundcloud", url: "https://soundcloud.com/linktrack-seed" }],
    });
  });

  it("is in the artist's order, without what is off and without the address for bookings", async () => {
    const { address } = await createPage([
      { kind: "text", note: "First" },
      { kind: "link", title: "Hidden", url: "https://example.com/1", isOn: false },
      { kind: "link", title: "Second", url: "https://example.com/2" },
      { kind: "booking", title: "Book me", email: "bookings@example.com" },
    ]);
    const { view } = await pageOf(address);
    expect(view.parts.map((part) => part.kind)).toEqual(["text", "link", "booking"]);
    expect(JSON.stringify(view)).not.toContain("bookings@example.com");
  });

  it("starts and ends on the artist's days", async () => {
    const { address, workspaceId } = await createPage([
      { kind: "text", note: "June only", showFrom: "2026-06-01", hideAfter: "2026-06-30" },
    ]);
    await db()
      .update(workspace)
      .set({ timezone: "Pacific/Auckland" })
      .where(eq(workspace.id, workspaceId));
    const shown = async (at: string) => (await pageOf(address, new Date(at))).view.parts.length;
    expect(await shown("2026-05-31T11:00:00Z")).toBe(0);
    expect(await shown("2026-05-31T13:00:00Z")).toBe(1);
    expect(await shown("2026-06-30T13:00:00Z")).toBe(0);
  });
});

describe("a release", () => {
  const SECRET = "https://covers.example.com/secret-artwork.jpg";
  async function createReleasePage() {
    const page = await createPage();
    const trackId = await createTrack(page.workspaceId, "Secret Title");
    await db()
      .update(track)
      .set({ artworkUrl: SECRET, version: "Extended Mix" })
      .where(eq(track.id, trackId));
    await db()
      .insert(trackReleaseLink)
      .values([
        {
          workspaceId: page.workspaceId,
          trackId,
          position: 2,
          url: "https://shop.example.com/secret",
        },
        {
          workspaceId: page.workspaceId,
          trackId,
          position: 1,
          url: "https://nova.bandcamp.com/track/secret",
        },
      ]);
    const [partId] = await addParts(page.workspaceId, [{ kind: "release", trackId }]);
    const change = (values: Partial<typeof track.$inferInsert>) =>
      db().update(track).set(values).where(eq(track.id, trackId));
    return { ...page, partId: partId!, trackId, change };
  }
  const art = () =>
    vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("bytes", { headers: { "content-type": "image/jpeg" } })),
    );

  it("is there while it is out, and every word and picture of it goes when it is not", async () => {
    const { address, partId, change } = await createReleasePage();
    const askPicture = async () => {
      const fetched = art();
      const { status } = await artistPagePicture(address, partId, fetched, now);
      return { status, asked: fetched.mock.calls.length };
    };
    const hidden = async () => {
      expect(JSON.stringify(await pageOf(address))).not.toMatch(/secret/i);
      expect(await askPicture()).toEqual({ status: 404, asked: 0 });
    };
    await hidden();

    await change({ status: "released", releaseDate: "2026-05-29" });
    expect((await pageOf(address)).view.parts).toEqual([
      {
        id: partId,
        kind: "release",
        title: "Secret Title (Extended Mix)",
        note: null,
        picture: `/@${address}/picture/${partId}`,
        stores: [
          { name: "Bandcamp", url: "https://nova.bandcamp.com/track/secret" },
          { name: null, url: "https://shop.example.com/secret" },
        ],
      },
    ]);
    expect(await askPicture()).toEqual({ status: 200, asked: 1 });

    // Taken back, put off, archived: gone at the next view.
    await change({ status: "scheduled" });
    await hidden();
    await change({ status: "released", releaseDate: "2026-06-20" });
    await hidden();
    await change({ releaseDate: "2026-05-29", archivedAt: now });
    await hidden();
  });

  it("has no picture while the page or the part is off", async () => {
    const { address, partId, workspaceId, change } = await createReleasePage();
    await change({ status: "released" });
    const status = async () => (await artistPagePicture(address, partId, art(), now)).status;
    expect(await status()).toBe(200);
    await db().update(artistPagePart).set({ isOn: false }).where(eq(artistPagePart.id, partId));
    expect(await status()).toBe(404);
    await db().update(artistPagePart).set({ isOn: true }).where(eq(artistPagePart.id, partId));
    await db()
      .update(artistPage)
      .set({ isOn: false })
      .where(eq(artistPage.workspaceId, workspaceId));
    expect(await status()).toBe(404);
  });

  it("goes with its track", async () => {
    const { address, trackId, change } = await createReleasePage();
    await change({ status: "released" });
    await db().delete(track).where(eq(track.id, trackId));
    expect((await pageOf(address)).view.parts).toEqual([]);
  });
});

describe("the address for bookings", () => {
  it("is for a press on a part that is there", async () => {
    const { address, ids } = await createPage([
      { kind: "booking", title: "Book me", email: "bookings@example.com" },
      { kind: "booking", title: "Hidden", email: "hidden@example.com", isOn: false },
      { kind: "text", note: "Hello" },
    ]);
    expect((await askForBooking(address, ids[0]!, now))?.email).toBe("bookings@example.com");
    expect(await askForBooking(address, ids[1]!, now)).toBeNull();
    expect(await askForBooking(address, ids[2]!, now)).toBeNull();
    const other = await createPage();
    expect(await askForBooking(other.address, ids[0]!, now)).toBeNull();
  });
});
