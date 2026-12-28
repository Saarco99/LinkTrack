import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  memberHeaders,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  catalogEvent,
  catalogLink,
  catalogLinkTrack,
  catalogTrack,
  listenLinkTrack,
  trackAsset,
  trackAudio,
} from "@/server/db/schema";
import type { CatalogDownload } from "@/server/domain/catalog";
import {
  getCatalogTimeline,
  listCatalogPersonTracks,
  getCatalogSummary,
} from "@/server/repositories/catalog-results";
import { ensureDownloadMark, findMarkMatches } from "@/server/repositories/download-marks";
import { catalogLinkForDelivery, saveCatalogSettings } from "./catalog";
import {
  acceptCatalogBeacon,
  loadCatalogPage,
  startCatalogDownload,
  streamCatalogAudio,
  submitCatalogAnswer,
} from "./catalog-page";

// Fictional data only (CLAUDE.md §9). Plans are off in this suite: everything is included.

const RENDERED = new Date("2026-12-22T09:00:00Z");
const at = (seconds: number) => new Date(RENDERED.getTime() + seconds * 1000);
const noMarks = { tool: null };

async function catalogFixture(downloads: CatalogDownload[] = ["on", "after_answer"]) {
  const first = await createListenFixture({ contactName: "Avery Example" });
  const second = await createListenFixture({ workspaceId: first.workspaceId });
  const tracks = [first.trackId, second.trackId];
  const saved = await saveCatalogSettings(first.workspaceId, {
    inEmails: true,
    audience: "everyone",
    lists: [],
    tiers: [],
    words: { heading: "More from Nova Lights" },
    tracks: tracks.map((trackId, index) => ({ trackId, download: downloads[index] ?? "off" })),
  });
  expect(saved).toEqual({ ok: true });
  const delivered = await catalogLinkForDelivery(first.workspaceId, first.contactId);
  const token = delivered?.url.split("/c/")[1];
  if (!token) throw new Error("expected a catalog link");
  const [link] = await db()
    .select({ id: catalogLink.id })
    .from(catalogLink)
    .where(eq(catalogLink.contactId, first.contactId));
  if (!link) throw new Error("expected a catalog row");
  return {
    workspaceId: first.workspaceId,
    contactId: first.contactId,
    tracks,
    token,
    linkId: link.id,
  };
}

function visit(fixture: { token: string; linkId: string }) {
  const sid = signListenSession(fixture.linkId, RENDERED);
  return {
    sid,
    send: (beacon: Record<string, unknown>, secondsLater: number) =>
      acceptCatalogBeacon({
        token: fixture.token,
        body: { sid, visible: true, events: [], listenedMs: 0, ...beacon },
        headers: browserHeaders(),
        now: at(secondsLater),
      }),
  };
}

async function linkTotals(linkId: string) {
  const [row] = await db()
    .select({ sessions: catalogLink.sessions, plays: catalogLink.plays })
    .from(catalogLink)
    .where(eq(catalogLink.id, linkId));
  return row;
}

describe("loadCatalogPage", () => {
  it("lists the catalog's tracks in order, with the person's first name", async () => {
    const fixture = await catalogFixture();
    const page = await loadCatalogPage(fixture.token, browserHeaders(), {
      now: RENDERED,
      deps: noMarks,
    });
    expect(page?.firstName).toBe("Avery");
    expect(page?.words.heading).toBe("More from Nova Lights");
    expect(page?.tracks.map((track) => track.trackId)).toEqual(fixture.tracks);
    expect(page?.tracks.map((track) => track.downloadState)).toEqual(["ready", "needs_answer"]);
    expect(page?.tracks.every((track) => !track.isNew)).toBe(true);
  });

  it("shows tracks added since the last visit as new", async () => {
    const fixture = await catalogFixture();
    await db()
      .update(catalogLink)
      .set({ lastVisitAt: at(-60) })
      .where(eq(catalogLink.id, fixture.linkId));
    await db()
      .update(catalogTrack)
      .set({ addedAt: at(-30) })
      .where(eq(catalogTrack.trackId, fixture.tracks[1]!));
    await db()
      .update(catalogTrack)
      .set({ addedAt: at(-3600) })
      .where(eq(catalogTrack.trackId, fixture.tracks[0]!));
    const page = await loadCatalogPage(fixture.token, browserHeaders(), {
      now: RENDERED,
      deps: noMarks,
    });
    expect(page?.tracks.map((track) => track.isNew)).toEqual([false, true]);
  });

  it("leaves out a track whose audio is gone, and closes when none can play", async () => {
    const fixture = await catalogFixture();
    const removeAudio = async (trackId: string) => {
      await db().delete(trackAsset).where(eq(trackAsset.trackId, trackId));
      await db().delete(trackAudio).where(eq(trackAudio.trackId, trackId));
    };
    await removeAudio(fixture.tracks[1]!);
    const page = await loadCatalogPage(fixture.token, browserHeaders(), {
      now: RENDERED,
      deps: noMarks,
    });
    expect(page?.tracks.map((track) => track.trackId)).toEqual([fixture.tracks[0]]);

    await removeAudio(fixture.tracks[0]!);
    expect(
      await loadCatalogPage(fixture.token, browserHeaders(), { now: RENDERED, deps: noMarks }),
    ).toBeNull();
    expect(await catalogLinkForDelivery(fixture.workspaceId, fixture.contactId)).toBeNull();
  });

  it("is null for an unknown token", async () => {
    expect(await loadCatalogPage("B".repeat(22), browserHeaders())).toBeNull();
  });
});

describe("catalog beacons", () => {
  it("counts a visit and a play on a catalog track", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    expect(await page.send({ events: ["page_view"] }, 1)).toBe("recorded");
    expect(
      await page.send({ events: ["play_start"], listenedMs: 8000, track: fixture.tracks[0] }, 10),
    ).toBe("recorded");
    expect(await linkTotals(fixture.linkId)).toEqual({ sessions: 1, plays: 1 });
    const [perTrack] = await db()
      .select({ plays: catalogLinkTrack.plays, listenedMs: catalogLinkTrack.listenedMs })
      .from(catalogLinkTrack)
      .where(
        and(
          eq(catalogLinkTrack.catalogLinkId, fixture.linkId),
          eq(catalogLinkTrack.trackId, fixture.tracks[0]!),
        ),
      );
    expect(perTrack).toEqual({ plays: 1, listenedMs: 8000 });
  });

  it("records nothing but the visit for a track that is not in the catalog", async () => {
    const fixture = await catalogFixture();
    const outside = await createListenFixture({ workspaceId: fixture.workspaceId });
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    await page.send({ events: ["play_start"], listenedMs: 8000, track: outside.trackId }, 10);
    expect(await linkTotals(fixture.linkId)).toEqual({ sessions: 1, plays: 0 });
  });

  it("does not count the artist", async () => {
    const fixture = await catalogFixture();
    const sid = signListenSession(fixture.linkId, RENDERED);
    const result = await acceptCatalogBeacon({
      token: fixture.token,
      body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
      headers: await memberHeaders(fixture.workspaceId),
      now: at(1),
    });
    expect(result).toBe("ignored");
    expect(
      await submitCatalogAnswer({
        token: fixture.token,
        trackId: fixture.tracks[0]!,
        willPlay: "yes",
        signedSessionId: sid,
        headers: await memberHeaders(fixture.workspaceId),
      }),
    ).toEqual({ ok: false, error: "preview" });
  });
});

describe("catalog answers", () => {
  const feedbackEvents = (workspaceId: string) =>
    db()
      .select({ sessionId: catalogEvent.catalogSessionId, trackId: catalogEvent.trackId })
      .from(catalogEvent)
      .where(and(eq(catalogEvent.workspaceId, workspaceId), eq(catalogEvent.type, "feedback")));
  const answer = (fixture: { token: string; tracks: string[] }, signedSessionId: string | null) =>
    submitCatalogAnswer({
      token: fixture.token,
      trackId: fixture.tracks[0],
      willPlay: "maybe",
      signedSessionId,
      headers: browserHeaders(),
      now: at(30),
    });

  it("records the answer in the visit it was given in", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    expect(await page.send({ events: ["page_view"] }, 1)).toBe("recorded");
    expect(await answer(fixture, page.sid)).toEqual({ ok: true });
    expect(await feedbackEvents(fixture.workspaceId)).toEqual([
      { sessionId: page.sid.split(".")[0], trackId: fixture.tracks[0] },
    ]);
  });

  it("keeps the answer but records no visit event without a session a beacon created", async () => {
    const fixture = await catalogFixture();
    const unreported = signListenSession(fixture.linkId, RENDERED);
    const other = await catalogFixture();
    const foreign = visit(other);
    await foreign.send({ events: ["page_view"] }, 1);
    for (const sid of [null, "forged", unreported, foreign.sid]) {
      expect(await answer(fixture, sid)).toEqual({ ok: true });
    }
    expect(await feedbackEvents(fixture.workspaceId)).toEqual([]);
    const [saved] = await db()
      .select({ willPlay: catalogLinkTrack.willPlay })
      .from(catalogLinkTrack)
      .where(eq(catalogLinkTrack.catalogLinkId, fixture.linkId));
    expect(saved?.willPlay).toBe("maybe");
  });
});

describe("catalog downloads", () => {
  it("refuses a download before an answer", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    const before = await startCatalogDownload(
      {
        token: fixture.token,
        track: fixture.tracks[1]!,
        signedSessionId: page.sid,
        headers: browserHeaders(),
        now: at(5),
      },
      noMarks,
    );
    expect(before).toEqual({ ok: false, reason: "unavailable" });

    expect(
      await submitCatalogAnswer({
        token: fixture.token,
        trackId: fixture.tracks[1]!,
        willPlay: "maybe",
        signedSessionId: page.sid,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: true });
    const after = await startCatalogDownload(
      {
        token: fixture.token,
        track: fixture.tracks[1]!,
        signedSessionId: page.sid,
        headers: browserHeaders(),
        now: at(6),
      },
      noMarks,
    );
    expect(after).toMatchObject({ ok: true, counted: true });
    if (after.ok)
      expect(after.location).toMatch(new RegExp(`^/c/${fixture.token}/download/file\\?`));
  });

  it("refuses a track whose downloads are off", async () => {
    const fixture = await catalogFixture(["off", "off"]);
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    expect(
      await startCatalogDownload(
        {
          token: fixture.token,
          track: fixture.tracks[0]!,
          signedSessionId: page.sid,
          headers: browserHeaders(),
          now: at(5),
        },
        noMarks,
      ),
    ).toEqual({ ok: false, reason: "unavailable" });
  });

  it("names the person when a catalog copy leaks", async () => {
    const fixture = await catalogFixture();
    const { mark } = await ensureDownloadMark(
      fixture.workspaceId,
      { catalogLinkId: fixture.linkId },
      fixture.tracks[0]!,
    );
    expect(await findMarkMatches(fixture.workspaceId, [mark])).toEqual([
      expect.objectContaining({
        recipientName: "Avery Example",
        contactId: fixture.contactId,
        fromCatalog: true,
      }),
    ]);
  });
});

describe("catalog audio", () => {
  it("streams nothing for a track that left the catalog", async () => {
    const fixture = await catalogFixture();
    await db().delete(catalogTrack).where(eq(catalogTrack.trackId, fixture.tracks[1]!));
    const response = await streamCatalogAudio(
      { token: fixture.token, track: fixture.tracks[1]!, range: null },
      () => Promise.reject(new Error("no request expected")),
    );
    expect(response.status).toBe(404);
  });
});

describe("the artist's catalog results", () => {
  it("shows what the person played, how far, and what they answered", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    // Half of the fixture's 300-second track, within the time since the page opened.
    await page.send(
      {
        events: ["play_start", "progress_25", "progress_50"],
        listenedMs: 150_000,
        track: fixture.tracks[0],
      },
      170,
    );
    expect(
      await submitCatalogAnswer({
        token: fixture.token,
        trackId: fixture.tracks[1],
        willPlay: "yes",
        signedSessionId: page.sid,
        headers: browserHeaders(),
        now: at(180),
      }),
    ).toEqual({ ok: true });

    const rows = await listCatalogPersonTracks(fixture.workspaceId);
    expect(
      rows.map((row) => [row.trackId, row.name, row.plays, row.maxDepthPercent, row.willPlay]),
    ).toEqual([
      [fixture.tracks[0], "Avery Example", 1, 50, null],
      [fixture.tracks[1], "Avery Example", 0, 0, "yes"],
    ]);

    const timeline = await getCatalogTimeline(fixture.workspaceId, fixture.contactId);
    // One beacon carries the play and its depth, at the same moment.
    expect(timeline.map((entry) => entry.kind)[0]).toBe("answered");
    expect(
      timeline
        .map((entry) => entry.kind)
        .slice(1, 4)
        .sort(),
    ).toEqual(["listen_depth", "listen_depth", "played"]);
    expect(timeline.at(-1)?.kind).toBe("opened");
    expect(timeline[0]).toMatchObject({ kind: "answered", willPlay: "yes" });
    expect(await getCatalogTimeline(fixture.workspaceId, crypto.randomUUID())).toEqual([]);
    expect(await getCatalogSummary(fixture.workspaceId)).toEqual({
      opened: 1,
      listened: 1,
      downloads: 0,
    });
    expect(await getCatalogSummary(crypto.randomUUID())).toEqual({
      opened: 0,
      listened: 0,
      downloads: 0,
    });
  });
});

describe("how much of a catalog track was heard", () => {
  it("is the real share, also for a few seconds", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    const [track] = fixture.tracks;
    const heard = async () =>
      (await listCatalogPersonTracks(fixture.workspaceId)).map((row) => row.maxDepthPercent);
    await page.send(
      { events: ["play_start"], listenedMs: 30_000, heard: [[0, 30_000, 1]], track },
      40,
    );
    expect(await heard()).toEqual([10]);
    // More than was listened to: not taken.
    await page.send({ listenedMs: 31_000, heard: [[0, 200_000, 1]], track }, 45);
    expect(await heard()).toEqual([10]);
    // The listened time stops at 330 seconds, and the share goes on.
    await page.send({ listenedMs: 330_000, heard: [[0, 165_000, 2]], track }, 345);
    expect(await heard()).toEqual([55]);
    await page.send(
      {
        listenedMs: 385_000,
        heard: [
          [0, 165_000, 2],
          [165_000, 220_000, 1],
        ],
        track,
      },
      400,
    );
    expect(await heard()).toEqual([73]);
  });

  it("is a share of the file that played, not of the length the artist typed", async () => {
    const fixture = await catalogFixture();
    const page = visit(fixture);
    await page.send({ events: ["page_view"] }, 1);
    await page.send(
      {
        events: ["play_start"],
        listenedMs: 60_000,
        heard: [[0, 60_000, 1]],
        heardLengthMs: 600_000,
        track: fixture.tracks[0],
      },
      70,
    );
    expect(
      (await listCatalogPersonTracks(fixture.workspaceId)).map((row) => row.maxDepthPercent),
    ).toEqual([10]);
  });
});

describe("a catalog with the tracks of a release", () => {
  it("lists them one by one, and counts their plays on the catalog, not on the release's link", async () => {
    const ep = await createReleaseFixture({
      titles: ["Night Drive", "Slow Tide"],
      contactName: "Avery Example",
    });
    const [, second = ""] = ep.trackIds;
    const saved = await saveCatalogSettings(ep.workspaceId, {
      inEmails: true,
      audience: "everyone",
      lists: [],
      tiers: [],
      words: { heading: "More from Nova Lights" },
      tracks: ep.trackIds.map((trackId) => ({ trackId, download: "off" as const })),
    });
    expect(saved).toEqual({ ok: true });
    const delivered = await catalogLinkForDelivery(ep.workspaceId, ep.contactId);
    const token = delivered?.url.split("/c/")[1];
    const [link] = await db()
      .select({ id: catalogLink.id })
      .from(catalogLink)
      .where(eq(catalogLink.contactId, ep.contactId));
    if (!token || !link) throw new Error("expected a catalog link");
    const page = await loadCatalogPage(token, browserHeaders(), { now: RENDERED, deps: noMarks });
    expect(page?.tracks.map((track) => track.trackId)).toEqual(ep.trackIds);

    const catalogVisit = visit({ token, linkId: link.id });
    expect(await catalogVisit.send({ events: ["page_view"] }, 1)).toBe("recorded");
    expect(
      await catalogVisit.send({ events: ["play_start"], listenedMs: 8000, track: second }, 10),
    ).toBe("recorded");
    expect(await linkTotals(link.id)).toEqual({ sessions: 1, plays: 1 });
    expect(
      await db()
        .select({ trackId: listenLinkTrack.trackId })
        .from(listenLinkTrack)
        .where(eq(listenLinkTrack.listenLinkId, ep.linkId)),
    ).toEqual([]);
  });
});
