import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  memberHeaders,
  SOUNDCLOUD_SECRET_URL,
  type ListenFixtureOptions,
} from "@tests/integration/listening-fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { signDownload, signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { listenEvent, listenLink, listenSession, releaseClick } from "@/server/db/schema";
import {
  acceptBeacon,
  loadListeningPage,
  loadOutNowPage,
  loadSoundCloudHandoff,
  openSoundCloud,
  recordReleaseClick,
  startDownload,
  submitFeedback,
  submitWillPlay,
} from "./listening";
import { countStorePresses } from "@/server/domain/release-day";
import { recordStoreClick } from "@/server/repositories/release-day";
import { streamAudio, streamDownloadFile, type Fetch } from "./listening-media";
import { getReleaseDay, saveReleaseDay } from "./release-day";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const BEATPORT = "https://www.beatport.com/track/night-drive/1";
const SMART = "https://example.com/night-drive";

/** A recipient's link to a track that is out today, with a stream and a download. */
async function outLink(options: ListenFixtureOptions = {}) {
  const fixture = await createListenFixture({ allowDownload: true, ...options });
  const userId = await createUser();
  const saved = await saveReleaseDay(
    fixture.workspaceId,
    fixture.trackId,
    {
      releaseDate: "2026-12-01",
      links: [
        { url: BEATPORT, label: null },
        { url: SMART, label: null },
      ],
    },
    userId,
  );
  if (!saved.ok || !saved.out) throw new Error("not out");
  return fixture;
}

const neverFetch = vi.fn<Fetch>(async () => {
  throw new Error("the private audio must not be fetched");
});

async function linkPlays(linkId: string) {
  const [row] = await db()
    .select({ plays: listenLink.plays, sessions: listenLink.sessions })
    .from(listenLink)
    .where(eq(listenLink.id, linkId));
  return row;
}

async function clicksOf(linkId: string) {
  return db()
    .select({ store: releaseClick.store, url: releaseClick.url })
    .from(releaseClick)
    .where(eq(releaseClick.listenLinkId, linkId));
}

/** A rendered Out now page that a visible tab reported, as the browser does. */
async function viewed(fixture: { token: string; linkId: string }) {
  const sid = signListenSession(fixture.linkId);
  const result = await acceptBeacon({
    token: fixture.token,
    body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
    headers: browserHeaders(),
  });
  expect(result).toBe("recorded");
  return sid;
}

describe("loadOutNowPage", () => {
  it("shows the store buttons in order, named from their address", async () => {
    const fixture = await outLink();
    const page = await loadOutNowPage(fixture.token, browserHeaders());
    expect(page?.links).toEqual([
      { store: 1, label: "Beatport", url: BEATPORT },
      { store: 2, label: null, url: SMART },
    ]);
    expect(page?.track).toMatchObject({ title: "Night Drive", version: "Extended Mix" });
    expect(page?.firstName).toBe("Avery");
    // The private page is gone for this link.
    expect(await loadListeningPage(fixture.token, browserHeaders())).toBeNull();
  });

  it("is null for a track that is not out, so the private page shows", async () => {
    const fixture = await createListenFixture();
    expect(await loadOutNowPage(fixture.token, browserHeaders())).toBeNull();
    expect(await loadListeningPage(fixture.token, browserHeaders())).not.toBeNull();
  });

  it("answers expired, revoked and unknown links like any closed link", async () => {
    for (const state of ["expired", "revoked"] as const) {
      const fixture = await outLink({ state });
      expect(await loadOutNowPage(fixture.token, browserHeaders())).toBeNull();
      expect(await loadListeningPage(fixture.token, browserHeaders())).toBeNull();
    }
    expect(await loadOutNowPage("not-a-token", browserHeaders())).toBeNull();
  });
});

describe("an out track's private audio", () => {
  it("is not streamed", async () => {
    const fixture = await outLink();
    const response = await streamAudio({ token: fixture.token, range: null }, neverFetch);
    expect(response.status).toBe(404);
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("is not downloaded, even with a grant made before release", async () => {
    const fixture = await outLink();
    const sid = await viewed(fixture);
    expect(
      await startDownload({
        token: fixture.token,
        signedSessionId: sid,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    const grant = signDownload({ linkId: fixture.linkId });
    const file = await streamDownloadFile(
      {
        token: fixture.token,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
      },
      { fetchImpl: neverFetch, tool: null },
    );
    expect(file.status).toBe(404);
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("has no SoundCloud hand-off", async () => {
    const fixture = await outLink({
      stream: { kind: "soundcloud_secret", url: SOUNDCLOUD_SECRET_URL, soundcloudTrackId: "42" },
    });
    expect(await loadSoundCloudHandoff(fixture.token, null)).toBeNull();
    expect(
      await openSoundCloud({
        token: fixture.token,
        request: { sid: signListenSession(fixture.linkId), visible: true },
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false });
  });

  it("takes no feedback or answer", async () => {
    const fixture = await outLink();
    expect(
      await submitFeedback({
        token: fixture.token,
        feedback: { rating: 5, comment: "Late", publicCredit: false, creditName: undefined },
        signedSessionId: null,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(
      await submitWillPlay({
        token: fixture.token,
        willPlay: "yes",
        signedSessionId: null,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, error: "unavailable" });
  });

  it("counts a visit as an open, never as a play", async () => {
    const fixture = await outLink();
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 120_000));
    await acceptBeacon({
      token: fixture.token,
      body: {
        sid,
        visible: true,
        events: ["page_view", "play_start", "progress_25"],
        listenedMs: 60_000,
      },
      headers: browserHeaders(),
    });
    expect(await linkPlays(fixture.linkId)).toEqual({ plays: 0, sessions: 1 });
    const events = await db()
      .select({ type: listenEvent.type })
      .from(listenEvent)
      .innerJoin(listenSession, eq(listenSession.id, listenEvent.listenSessionId))
      .where(eq(listenSession.listenLinkId, fixture.linkId));
    expect(events.map((row) => row.type)).toEqual(["page_view"]);
  });
});

describe("a track that is out, inside a link to a release", () => {
  /** An EP link whose second track is out; the others are not. */
  async function epWithOneOut() {
    const fixture = await createReleaseFixture({ allowDownload: true });
    const [kept = "", out = ""] = fixture.trackIds;
    const saved = await saveReleaseDay(
      fixture.workspaceId,
      out,
      { releaseDate: "2026-12-01", links: [{ url: BEATPORT, label: null }] },
      await createUser(),
    );
    if (!saved.ok || !saved.out) throw new Error("not out");
    return { ...fixture, kept, out };
  }

  it("is shown with no player and no download, and the others are unchanged", async () => {
    const fixture = await epWithOneOut();
    const page = await loadListeningPage(fixture.token, browserHeaders());
    const byId = new Map(page?.tracks.map((item) => [item.trackId, item]));
    expect(byId.get(fixture.out)).toMatchObject({ player: { kind: "none" }, download: "off" });
    expect(byId.get(fixture.kept)?.player.kind).not.toBe("none");
    expect(byId.get(fixture.kept)?.download).toBe("ready");
  });

  it("carries the out track's store buttons, and none for the others", async () => {
    const fixture = await epWithOneOut();
    const page = await loadListeningPage(fixture.token, browserHeaders());
    const byId = new Map(page?.tracks.map((item) => [item.trackId, item]));
    expect(byId.get(fixture.out)?.storeLinks).toEqual([
      { store: 1, label: "Beatport", url: BEATPORT },
    ]);
    expect(byId.get(fixture.kept)?.storeLinks).toEqual([]);
  });

  it("is not streamed or downloaded", async () => {
    const fixture = await epWithOneOut();
    const audio = await streamAudio(
      { token: fixture.token, track: fixture.out, range: null },
      neverFetch,
    );
    expect(audio.status).toBe(404);
    const sid = await viewed(fixture);
    expect(
      await startDownload({
        token: fixture.token,
        track: fixture.out,
        signedSessionId: sid,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    const grant = signDownload({ linkId: fixture.linkId, trackId: fixture.out });
    const file = await streamDownloadFile(
      {
        token: fixture.token,
        track: fixture.out,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
      },
      { fetchImpl: neverFetch, tool: null },
    );
    expect(file.status).toBe(404);
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("takes no answer for it, and still takes one for the others", async () => {
    const fixture = await epWithOneOut();
    const answer = (trackId: string) =>
      submitWillPlay({
        token: fixture.token,
        willPlay: "yes",
        trackId,
        signedSessionId: null,
        headers: browserHeaders(),
      });
    expect(await answer(fixture.out)).toEqual({ ok: false, error: "unavailable" });
    expect(await answer(fixture.kept)).toMatchObject({ ok: true });
  });

  it("counts no play for it", async () => {
    const fixture = await epWithOneOut();
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 120_000));
    await acceptBeacon({
      token: fixture.token,
      body: {
        sid,
        visible: true,
        events: ["page_view", "play_start", "progress_25"],
        listenedMs: 60_000,
        track: fixture.out,
      },
      headers: browserHeaders(),
    });
    expect(await linkPlays(fixture.linkId)).toEqual({ plays: 0, sessions: 1 });
  });
});

describe("recordReleaseClick", () => {
  it("records a press on a store button as its own event, once per visit and store", async () => {
    const fixture = await outLink();
    const sid = await viewed(fixture);
    const press = (store: number) =>
      recordReleaseClick({
        token: fixture.token,
        body: { sid, visible: true, store },
        headers: browserHeaders(),
      });
    expect(await press(1)).toBe("recorded");
    expect(await press(1)).toBe("ignored");
    expect(await press(2)).toBe("recorded");
    expect((await clicksOf(fixture.linkId)).sort((a, b) => a.store.localeCompare(b.store))).toEqual(
      [
        { store: "Beatport", url: BEATPORT },
        { store: "Listen", url: SMART },
      ],
    );
    // Never a play.
    expect(await linkPlays(fixture.linkId)).toEqual({ plays: 0, sessions: 1 });
  });

  it("ignores bots, the artist, hidden tabs, unknown buttons and visits never seen", async () => {
    const fixture = await outLink();
    const sid = await viewed(fixture);
    const press = (body: object, headers = browserHeaders()) =>
      recordReleaseClick({
        token: fixture.token,
        body: { sid, visible: true, store: 1, ...body },
        headers,
      });
    expect(
      await press({}, browserHeaders({ "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })),
    ).toBe("ignored");
    expect(await press({}, await memberHeaders(fixture.workspaceId))).toBe("ignored");
    expect(await press({ visible: false })).toBe("ignored");
    expect(await press({ store: 3 })).toBe("ignored");
    expect(await press({ sid: signListenSession(fixture.linkId) })).toBe("ignored");
    expect(await clicksOf(fixture.linkId)).toEqual([]);
  });

  it("is unavailable on a link whose track is not out, and on closed links", async () => {
    const notOut = await createListenFixture();
    expect(
      await recordReleaseClick({
        token: notOut.token,
        body: { sid: signListenSession(notOut.linkId), visible: true, store: 1 },
        headers: browserHeaders(),
      }),
    ).toBe("unavailable");
    const revoked = await outLink({ state: "revoked" });
    expect(
      await recordReleaseClick({
        token: revoked.token,
        body: { sid: signListenSession(revoked.linkId), visible: true, store: 1 },
        headers: browserHeaders(),
      }),
    ).toBe("unavailable");
  });
});

describe("store button presses on the track page", () => {
  const SPOTIFY_SINGLE = "https://open.spotify.com/track/single";
  const SPOTIFY_ALBUM = "https://open.spotify.com/album/album";

  async function setLinks(
    fixture: { workspaceId: string; trackId: string },
    links: { url: string; label: string | null }[],
  ) {
    const saved = await saveReleaseDay(
      fixture.workspaceId,
      fixture.trackId,
      { releaseDate: "2026-12-01", links },
      await createUser(),
    );
    expect(saved).toMatchObject({ ok: true, out: true });
  }

  async function pressesOf(fixture: { workspaceId: string; trackId: string }) {
    const view = await getReleaseDay(fixture.workspaceId, fixture.trackId);
    if (!view) throw new Error("no release day");
    return countStorePresses(view.links, view.clicks, "Listen");
  }

  const press = (fixture: { token: string }, sid: string, store: number) =>
    recordReleaseClick({
      token: fixture.token,
      body: { sid, visible: true, store },
      headers: browserHeaders(),
    });

  it("keeps a renamed button's presses in one row", async () => {
    const fixture = await outLink();
    expect(await press(fixture, await viewed(fixture), 1)).toBe("recorded");
    await setLinks(fixture, [
      { url: BEATPORT, label: "Buy on Beatport" },
      { url: SMART, label: null },
    ]);
    expect(await press(fixture, await viewed(fixture), 1)).toBe("recorded");
    expect(await pressesOf(fixture)).toEqual({ links: [2, 0], earlier: [] });
  });

  it("counts two buttons with the same name apart, each once per visit", async () => {
    const fixture = await outLink();
    await setLinks(fixture, [
      { url: SPOTIFY_SINGLE, label: null },
      { url: SPOTIFY_ALBUM, label: null },
    ]);
    const sid = await viewed(fixture);
    expect(await press(fixture, sid, 1)).toBe("recorded");
    expect(await press(fixture, sid, 2)).toBe("recorded");
    expect(await press(fixture, sid, 2)).toBe("ignored");
    expect(await pressesOf(fixture)).toEqual({ links: [1, 1], earlier: [] });
  });

  it("still shows presses recorded before links were kept", async () => {
    const fixture = await outLink();
    const sid = await viewed(fixture);
    const [session] = await db()
      .select({ id: listenSession.id })
      .from(listenSession)
      .where(eq(listenSession.listenLinkId, fixture.linkId));
    if (!session) throw new Error("no visit");
    await db()
      .insert(releaseClick)
      .values(
        ["Beatport", "Old shop"].map((store) => ({
          workspaceId: fixture.workspaceId,
          listenLinkId: fixture.linkId,
          listenSessionId: session.id,
          trackId: fixture.trackId,
          store,
        })),
      );
    expect(await press(fixture, sid, 1)).toBe("recorded");
    expect(await pressesOf(fixture)).toEqual({
      links: [2, 0],
      earlier: [{ store: "Old shop", count: 1 }],
    });
    // Older rows still count once per visit and name.
    const again = await db()
      .insert(releaseClick)
      .values({
        workspaceId: fixture.workspaceId,
        listenLinkId: fixture.linkId,
        listenSessionId: session.id,
        trackId: fixture.trackId,
        store: "Old shop",
      })
      .onConflictDoNothing()
      .returning({ id: releaseClick.id });
    expect(again).toEqual([]);
    expect((await pressesOf(fixture)).earlier).toEqual([{ store: "Old shop", count: 1 }]);
  });

  it("refuses a link that is not one of the track's buttons", async () => {
    const fixture = await outLink();
    await viewed(fixture);
    const [session] = await db()
      .select({ id: listenSession.id })
      .from(listenSession)
      .where(eq(listenSession.listenLinkId, fixture.linkId));
    if (!session) throw new Error("no visit");
    const stored = await recordStoreClick(fixture.workspaceId, {
      listenLinkId: fixture.linkId,
      sessionId: session.id,
      trackId: fixture.trackId,
      store: "Beatport",
      url: "https://www.beatport.com/track/someone-else/2",
      now: new Date(),
    });
    expect(stored).toBe(false);
    expect(await clicksOf(fixture.linkId)).toEqual([]);
  });
});
