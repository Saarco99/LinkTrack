import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  memberHeaders,
  type ReleaseFixture,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  feedback,
  listenEvent,
  listenLink,
  listenLinkTrack,
  listenSession,
  listenSessionTrack,
  releaseTrack,
} from "@/server/db/schema";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { acceptBeacon, loadListeningPage, submitFeedback, submitWillPlay } from "./listening";
import { streamArtwork, streamAudio } from "./listening-media";

// Every track of the fixture is 300 s long.
const RENDERED = new Date("2026-12-15T09:00:00Z");
const PAGE_VIEW = ["page_view"] as const;
const WHOLE = ["play_start", "progress_25", "progress_50", "progress_75", "complete"] as const;

const at = (seconds: number) => new Date(RENDERED.getTime() + seconds * 1000);

async function freshFixture(
  options: Parameters<typeof createReleaseFixture>[0] = {},
): Promise<ReleaseFixture> {
  const fixture = await createReleaseFixture(options);
  // The fixture's link is open around the real clock; these tests run on their own.
  await db()
    .update(listenLink)
    .set({ tokenIssuedAt: at(-3600), expiresAt: at(30 * 86_400) })
    .where(eq(listenLink.id, fixture.linkId));
  return fixture;
}

/** One visit to the page, sending beacons the way the browser does. */
function visit(fixture: ReleaseFixture, renderedAt = RENDERED) {
  const sid = signListenSession(fixture.linkId, renderedAt);
  return {
    sid,
    sessionId: sid.split(".")[0] ?? "",
    send: (beacon: Record<string, unknown>, secondsLater: number) =>
      acceptBeacon({
        token: fixture.token,
        body: { sid, visible: true, events: [], listenedMs: 0, ...beacon },
        headers: browserHeaders(),
        now: new Date(renderedAt.getTime() + secondsLater * 1000),
      }),
  };
}

async function linkRow(linkId: string) {
  const [row] = await db().select().from(listenLink).where(eq(listenLink.id, linkId));
  if (!row) throw new Error("link not found");
  return row;
}

async function trackNumbers(fixture: ReleaseFixture) {
  const rows = await db()
    .select()
    .from(listenLinkTrack)
    .where(eq(listenLinkTrack.listenLinkId, fixture.linkId));
  return fixture.trackIds.map((id) => {
    const row = rows.find((candidate) => candidate.trackId === id);
    return row
      ? {
          plays: row.plays,
          depth: row.maxDepthPercent,
          listenedMs: row.listenedMs,
          completed: row.completedAt !== null,
        }
      : null;
  });
}

async function eventsOf(sessionId: string) {
  return db()
    .select({ type: listenEvent.type, trackId: listenEvent.trackId })
    .from(listenEvent)
    .where(eq(listenEvent.listenSessionId, sessionId))
    .orderBy(listenEvent.id);
}

describe("the page of a release", () => {
  it("lists the tracks in the artist's order behind one link", async () => {
    const fixture = await freshFixture();
    const page = await loadListeningPage(fixture.token, browserHeaders(), at(0));
    expect(page).toMatchObject({
      firstName: "Avery",
      content: { release: { title: expect.any(String) }, artistName: "Nova Lights" },
      soundcloudLink: false,
    });
    expect(page?.tracks.map((track) => [track.trackId, track.title, track.download])).toEqual([
      [fixture.trackIds[0], "Night Drive", "off"],
      [fixture.trackIds[1], "Slow Tide", "off"],
      [fixture.trackIds[2], "Glass Harbour", "off"],
    ]);
    expect(page?.tracks.map((track) => track.player)).toEqual(
      fixture.trackIds.map((id) => ({
        kind: "audio",
        src: `/l/${fixture.token}/audio?track=${id}&link=1`,
        peaks: null,
        durationMs: null,
      })),
    );
  });

  it("follows a change of the release on links already sent", async () => {
    const fixture = await freshFixture();
    const [, second = ""] = fixture.trackIds;
    await db()
      .delete(releaseTrack)
      .where(and(eq(releaseTrack.releaseId, fixture.releaseId), eq(releaseTrack.trackId, second)));
    const page = await loadListeningPage(fixture.token, browserHeaders(), at(0));
    expect(page?.tracks.map((track) => track.title)).toEqual(["Night Drive", "Glass Harbour"]);
    const audio = (track: string | null) =>
      streamAudio({ token: fixture.token, range: null, track, now: at(0) }, () => {
        throw new Error("nothing may be fetched");
      });
    expect((await audio(second)).status).toBe(404);
  });
});

describe("listening to a release", () => {
  it("counts each track on its own and totals the link", async () => {
    const fixture = await freshFixture();
    const [first = "", second = ""] = fixture.trackIds;
    const { send, sessionId } = visit(fixture);
    expect(await send({ events: PAGE_VIEW }, 1)).toBe("recorded");
    await send({ events: WHOLE, listenedMs: 300_000, heard: [[0, 300_000, 1]], track: first }, 310);
    await send(
      {
        events: ["play_start", "progress_25"],
        listenedMs: 90_000,
        heard: [[0, 90_000, 1]],
        heardLengthMs: 300_020,
        track: second,
      },
      400,
    );

    expect(await trackNumbers(fixture)).toEqual([
      { plays: 1, depth: 100, listenedMs: 300_000, completed: true },
      // 90 of the 300.02 seconds the player measured, rounded down.
      { plays: 1, depth: 29, listenedMs: 90_000, completed: false },
      null,
    ]);
    // One visit that played is one play, and the depth is over the whole release.
    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 1,
      plays: 1,
      listenedMs: 390_000,
      maxDepthPercent: 43,
      completedAt: null,
    });
    expect(await eventsOf(sessionId)).toEqual([
      { type: "page_view", trackId: null },
      ...WHOLE.map((type) => ({ type, trackId: first })),
      { type: "play_start", trackId: second },
      { type: "progress_25", trackId: second },
    ]);
    const heard = await db()
      .select({
        trackId: listenSessionTrack.trackId,
        heard: listenSessionTrack.heard,
        lengthMs: listenSessionTrack.heardLengthMs,
      })
      .from(listenSessionTrack)
      .where(eq(listenSessionTrack.listenSessionId, sessionId));
    // A page from before the length was sent has none.
    expect(new Map(heard.map((row) => [row.trackId, row.lengthMs]))).toEqual(
      new Map([
        [first, null],
        [second, 300_020],
      ]),
    );
    expect(new Map(heard.map((row) => [row.trackId, row.heard]))).toEqual(
      new Map([
        [first, [[0, 300_000, 1]]],
        [second, [[0, 90_000, 1]]],
      ]),
    );
    const [session] = await db()
      .select()
      .from(listenSession)
      .where(eq(listenSession.id, sessionId));
    expect(session).toMatchObject({ listenedMs: 390_000, heard: null });
  });

  it("counts a track as played only after more than five seconds on it", async () => {
    const fixture = await freshFixture();
    const [first = "", second = ""] = fixture.trackIds;
    const { send } = visit(fixture);
    await send({ events: PAGE_VIEW }, 1);
    // Five seconds on one track and five on another are not a play of either.
    await send({ events: ["play_start"], listenedMs: 5000, track: first }, 10);
    await send({ events: ["play_start"], listenedMs: 5000, track: second }, 20);
    expect((await trackNumbers(fixture)).map((row) => row?.plays ?? 0)).toEqual([0, 0, 0]);
    expect(await linkRow(fixture.linkId)).toMatchObject({ plays: 0, listenedMs: 10_000 });

    await send({ events: ["play_start"], listenedMs: 6000, track: second }, 30);
    expect((await trackNumbers(fixture)).map((row) => row?.plays ?? 0)).toEqual([0, 1, 0]);
    expect(await linkRow(fixture.linkId)).toMatchObject({ plays: 1, listenedMs: 11_000 });
  });

  it("is heard to the end only when every track was", async () => {
    const fixture = await freshFixture({ titles: ["Night Drive", "Slow Tide"] });
    const [first = "", second = ""] = fixture.trackIds;
    const { send } = visit(fixture);
    await send({ events: [...PAGE_VIEW, ...WHOLE], listenedMs: 300_000, track: first }, 310);
    expect((await linkRow(fixture.linkId)).completedAt).toBeNull();

    // The second track on another day: the numbers of both visits add up.
    const later = visit(fixture, at(86_400));
    await later.send({ events: [...PAGE_VIEW, ...WHOLE], listenedMs: 300_000, track: second }, 310);
    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 2,
      plays: 2,
      maxDepthPercent: 100,
      completedAt: at(86_400 + 310),
    });
  });

  it("counts nothing twice when beacons arrive again", async () => {
    const fixture = await freshFixture();
    const [first = ""] = fixture.trackIds;
    const { send } = visit(fixture);
    const beacon = {
      events: ["page_view", "play_start", "progress_25"],
      listenedMs: 80_000,
      track: first,
    };
    await send(beacon, 90);
    await send(beacon, 91);
    expect((await trackNumbers(fixture))[0]).toMatchObject({ plays: 1, listenedMs: 80_000 });
    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 1,
      plays: 1,
      listenedMs: 80_000,
    });
  });

  it("refuses more listening than the visit had time for, over all tracks", async () => {
    const fixture = await freshFixture();
    const [first = "", second = ""] = fixture.trackIds;
    const { send } = visit(fixture);
    await send({ events: [...PAGE_VIEW, "play_start"], listenedMs: 60_000, track: first }, 61);
    // Another 60 s one second later cannot be true.
    await send({ events: ["play_start", "progress_25"], listenedMs: 60_000, track: second }, 62);
    expect((await linkRow(fixture.linkId)).listenedMs).toBe(60_000);
    expect((await trackNumbers(fixture))[1]?.listenedMs ?? 0).toBe(0);
  });

  it("records nothing for a track of another release, or without naming the track", async () => {
    const fixture = await freshFixture();
    const other = await freshFixture({ workspaceId: fixture.workspaceId });
    const { send, sessionId } = visit(fixture);
    await send({ events: PAGE_VIEW }, 1);
    await send({ events: WHOLE, listenedMs: 300_000, track: other.trackIds[0] }, 310);
    await send({ events: WHOLE, listenedMs: 300_000 }, 311);
    expect(await trackNumbers(fixture)).toEqual([null, null, null]);
    expect(await trackNumbers(other)).toEqual([null, null, null]);
    expect(await linkRow(fixture.linkId)).toMatchObject({ plays: 0, listenedMs: 0 });
    expect(await eventsOf(sessionId)).toEqual([{ type: "page_view", trackId: null }]);
  });

  it("does not take a track on a single-track link", async () => {
    const fixture = await createListenFixture();
    const now = new Date();
    const sid = signListenSession(fixture.linkId, now);
    const result = await acceptBeacon({
      token: fixture.token,
      body: {
        sid,
        visible: true,
        events: ["page_view", "play_start"],
        listenedMs: 0,
        track: fixture.trackId,
      },
      headers: browserHeaders(),
      now: new Date(now.getTime() + 1000),
    });
    expect(result).toBe("ignored");
    expect(await linkRow(fixture.linkId)).toMatchObject({ sessions: 0, plays: 0 });
  });

  it("lets the visit that used the last play go on through the release", async () => {
    const fixture = await freshFixture({ playLimit: 1 });
    const [first = "", second = ""] = fixture.trackIds;
    const { send, sid } = visit(fixture);
    const audio = (track: string, signedSessionId: string | null) =>
      streamAudio({ token: fixture.token, range: null, track, signedSessionId, now: at(20) }, () =>
        Promise.resolve(new Response("sound", { headers: { "content-type": "audio/mpeg" } })),
      );
    expect((await audio(first, sid)).status).toBe(200);
    await send({ events: [...PAGE_VIEW, "play_start"], listenedMs: 6000, track: first }, 10);
    expect((await linkRow(fixture.linkId)).plays).toBe(1);

    expect((await audio(second, sid)).status).toBe(200);
    expect((await audio(second, null)).status).toBe(404);
    expect((await audio(second, signListenSession(fixture.linkId, at(15)))).status).toBe(404);
    const again = await loadListeningPage(fixture.token, browserHeaders(), at(30));
    expect(again?.tracks.map((track) => track.player.kind)).toEqual([
      "used_up",
      "used_up",
      "used_up",
    ]);
  });
});

describe("a link only serves its own tracks", () => {
  const never = () => {
    throw new Error("nothing may be fetched");
  };

  it("answers any other track like a closed link", async () => {
    const fixture = await freshFixture({ artworkUrl: "https://images.example.com/cover.jpg" });
    const sameWorkspace = await freshFixture({ workspaceId: fixture.workspaceId });
    const otherWorkspace = await freshFixture();
    for (const track of [
      sameWorkspace.trackIds[0],
      otherWorkspace.trackIds[0],
      "not-an-id",
      "",
      null,
    ]) {
      const request = { token: fixture.token, track, now: at(0) };
      const audio = await streamAudio({ ...request, range: null }, never);
      expect([audio.status, await audio.text()]).toEqual([404, ""]);
      expect((await streamArtwork(request, never)).status).toBe(404);
    }
  });

  it("does not serve a single-track link's own track under a track address", async () => {
    const fixture = await createListenFixture();
    const response = await streamAudio(
      { token: fixture.token, range: null, track: fixture.trackId },
      never,
    );
    expect(response.status).toBe(404);
  });
});

describe("answers about a release", () => {
  const answer = (fixture: ReleaseFixture, willPlay: "yes" | "maybe" | "no", trackId?: string) =>
    submitWillPlay({
      token: fixture.token,
      willPlay,
      ...(trackId === undefined ? {} : { trackId }),
      signedSessionId: null,
      headers: browserHeaders(),
      now: at(5),
    });

  it("keeps 'Will you play it?' per track, with the best one for the release", async () => {
    const fixture = await freshFixture();
    const other = await freshFixture({ workspaceId: fixture.workspaceId });
    const [first = "", second = ""] = fixture.trackIds;
    expect(await answer(fixture, "no", first)).toEqual({ ok: true, created: true });
    expect((await answer(fixture, "maybe", second)).ok).toBe(true);
    expect((await answer(fixture, "yes", other.trackIds[0])).ok).toBe(false);
    expect((await answer(fixture, "yes")).ok).toBe(false);
    expect((await answer(fixture, "yes", "not-an-id")).ok).toBe(false);

    const page = await loadListeningPage(fixture.token, browserHeaders(), at(6));
    expect(page?.tracks.map((track) => track.willPlay)).toEqual(["no", "maybe", null]);
    expect(page?.feedback?.willPlay).toBe("maybe");

    // Changing one's mind replaces that track's answer only.
    await answer(fixture, "no", second);
    const after = await loadListeningPage(fixture.token, browserHeaders(), at(7));
    expect(after?.tracks.map((track) => track.willPlay)).toEqual(["no", "no", null]);
    expect(after?.feedback?.willPlay).toBe("no");
  });

  it("keeps one rating and comment, and a favourite only from this release", async () => {
    const fixture = await freshFixture();
    const other = await freshFixture({ workspaceId: fixture.workspaceId });
    const send = (favoriteTrack: string | undefined) =>
      submitFeedback({
        token: fixture.token,
        feedback: feedbackInputSchema.parse({
          rating: "4",
          comment: "The second one is special.",
          favoriteTrack,
        }),
        signedSessionId: null,
        headers: browserHeaders(),
        now: at(8),
      });
    await send(fixture.trackIds[1]);
    const stored = () =>
      db().select().from(feedback).where(eq(feedback.listenLinkId, fixture.linkId));
    expect(await stored()).toMatchObject([
      {
        rating: 4,
        comment: "The second one is special.",
        favoriteTrackId: fixture.trackIds[1],
      },
    ]);
    await send(other.trackIds[0]);
    expect(await stored()).toMatchObject([{ rating: 4, favoriteTrackId: null }]);
  });

  it("takes no answers from the artist's own preview", async () => {
    const fixture = await freshFixture();
    const headers = await memberHeaders(fixture.workspaceId);
    const result = await submitWillPlay({
      token: fixture.token,
      willPlay: "yes",
      trackId: fixture.trackIds[0] ?? null,
      signedSessionId: null,
      headers,
      now: at(5),
    });
    expect(result).toEqual({ ok: false, error: "preview" });
  });
});
