import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { browserHeaders, createListenFixture } from "@tests/integration/listening-fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { catalogLink, listenLink, track, workspace } from "@/server/db/schema";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { listReleaseDayReminders } from "@/server/repositories/home";
import { catalogLinkForDelivery, saveCatalogSettings } from "./catalog";
import {
  acceptCatalogBeacon,
  loadCatalogPage,
  startCatalogDownload,
  streamCatalogAudio,
} from "./catalog-page";
import { acceptBeacon, recordReleaseClick } from "./listening";
import type { Fetch } from "./listening-media";
import { saveReleaseDay } from "./release-day";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const BEATPORT = "https://www.beatport.com/track/night-drive/1";
const LINKS = [{ url: BEATPORT, label: null }];
// 10:00 on 22 December in Berlin.
const NOW = new Date("2026-12-22T09:00:00Z");

async function inBerlin(workspaceId: string) {
  await db()
    .update(workspace)
    .set({ timezone: "Europe/Berlin" })
    .where(eq(workspace.id, workspaceId));
}

describe("listReleaseDayReminders", () => {
  it("says a track is out today, with its thank-you note to review", async () => {
    const fixture = await createListenFixture();
    await inBerlin(fixture.workspaceId);
    await db().update(listenLink).set({ plays: 1 }).where(eq(listenLink.id, fixture.linkId));
    const saved = await saveReleaseDay(
      fixture.workspaceId,
      fixture.trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      await createUser(),
      NOW,
    );
    if (!saved.ok) throw new Error("not saved");
    expect(await listReleaseDayReminders(fixture.workspaceId, NOW)).toEqual([
      {
        kind: "out_today",
        trackId: fixture.trackId,
        title: "Night Drive",
        thanksCampaignId: saved.thanksCampaignId,
      },
    ]);
    // The day after, Home says nothing more.
    expect(
      await listReleaseDayReminders(fixture.workspaceId, new Date("2026-12-23T09:00:00Z")),
    ).toEqual([]);
  });

  it("asks to set up release day when the date is today and it is not set", async () => {
    const fixture = await createListenFixture();
    await inBerlin(fixture.workspaceId);
    await db()
      .update(track)
      .set({ status: "scheduled", releaseDate: "2026-12-23" })
      .where(eq(track.id, fixture.trackId));
    // 23:30 UTC on the 22nd is already the 23rd in Berlin.
    expect(
      await listReleaseDayReminders(fixture.workspaceId, new Date("2026-12-22T23:30:00Z")),
    ).toEqual([{ kind: "set_up", trackId: fixture.trackId, title: "Night Drive" }]);
    expect(await listReleaseDayReminders(fixture.workspaceId, NOW)).toEqual([]);
  });

  it("says nothing for a track set ahead before its day", async () => {
    const fixture = await createListenFixture();
    await saveReleaseDay(
      fixture.workspaceId,
      fixture.trackId,
      { releaseDate: "2026-12-30", links: LINKS },
      await createUser(),
      NOW,
    );
    expect(await listReleaseDayReminders(fixture.workspaceId, NOW)).toEqual([]);
  });
});

describe("contact timeline", () => {
  it("shows a press on a store button as opening the release link", async () => {
    const fixture = await createListenFixture();
    await saveReleaseDay(
      fixture.workspaceId,
      fixture.trackId,
      { releaseDate: "2026-12-01", links: LINKS },
      await createUser(),
    );
    const sid = signListenSession(fixture.linkId);
    await acceptBeacon({
      token: fixture.token,
      body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
      headers: browserHeaders(),
    });
    await recordReleaseClick({
      token: fixture.token,
      body: { sid, visible: true, store: 1 },
      headers: browserHeaders(),
    });
    const timeline = await getContactTimeline(fixture.workspaceId, fixture.contactId);
    expect(timeline.map((entry) => entry.kind).sort()).toEqual(["opened", "release_link"]);
    expect(timeline.find((entry) => entry.kind === "release_link")).toMatchObject({
      store: "Beatport",
      trackTitle: "Night Drive",
    });
  });
});

describe("catalog", () => {
  const neverFetch = vi.fn<Fetch>(async () => {
    throw new Error("the private audio must not be fetched");
  });

  async function catalogWithOutTrack() {
    const first = await createListenFixture({ contactName: "Avery Example" });
    const saved = await saveCatalogSettings(first.workspaceId, {
      inEmails: true,
      audience: "everyone",
      lists: [],
      tiers: [],
      words: {},
      tracks: [{ trackId: first.trackId, download: "on" }],
    });
    expect(saved).toEqual({ ok: true });
    const delivered = await catalogLinkForDelivery(first.workspaceId, first.contactId);
    const token = delivered?.url.split("/c/")[1];
    const [link] = await db()
      .select({ id: catalogLink.id })
      .from(catalogLink)
      .where(eq(catalogLink.contactId, first.contactId));
    if (!token || !link) throw new Error("no catalog link");
    await saveReleaseDay(
      first.workspaceId,
      first.trackId,
      { releaseDate: "2026-12-01", links: LINKS },
      await createUser(),
    );
    return { ...first, token, catalogLinkId: link.id };
  }

  it("shows a track that is out with its store buttons instead of the player", async () => {
    const fixture = await catalogWithOutTrack();
    const page = await loadCatalogPage(fixture.token, browserHeaders());
    expect(page?.tracks[0]).toMatchObject({
      out: true,
      player: { kind: "none" },
      downloadState: "off",
      releaseLinks: [{ store: 1, label: "Beatport", url: BEATPORT }],
    });
  });

  it("serves no sound or file of it, and counts no play", async () => {
    const fixture = await catalogWithOutTrack();
    const audio = await streamCatalogAudio(
      { token: fixture.token, track: fixture.trackId, range: null },
      neverFetch,
    );
    expect(audio.status).toBe(404);
    expect(neverFetch).not.toHaveBeenCalled();
    const sid = signListenSession(fixture.catalogLinkId, new Date(Date.now() - 120_000));
    expect(
      await startCatalogDownload({
        token: fixture.token,
        track: fixture.trackId,
        signedSessionId: sid,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    await acceptCatalogBeacon({
      token: fixture.token,
      body: {
        sid,
        visible: true,
        events: ["page_view", "play_start"],
        listenedMs: 60_000,
        track: fixture.trackId,
      },
      headers: browserHeaders(),
    });
    const [totals] = await db()
      .select({ plays: catalogLink.plays })
      .from(catalogLink)
      .where(eq(catalogLink.id, fixture.catalogLinkId));
    expect(totals?.plays).toBe(0);
  });
});
