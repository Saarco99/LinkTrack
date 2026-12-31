import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  memberHeaders,
  SOUNDCLOUD_SECRET_URL,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { generateListenToken, hashListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  feedback,
  listenEvent,
  listenLink,
  listenLinkToken,
  listenSession,
  message,
} from "@/server/db/schema";
import type { Beacon } from "@/server/domain/listening/beacon";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { recordBeacon, recordDownload } from "@/server/repositories/listen-activity";
import {
  getDownloadAsset,
  getFeedback,
  getLinkTrack,
  getListenPageContent,
  getStreamAsset,
  saveFeedback,
  storeListenToken,
} from "@/server/repositories/listen-links";
import {
  acceptBeacon,
  issueListenToken,
  loadListeningPage,
  openListenLink,
  startDownload,
  submitFeedback,
} from "./listening";

const SECOND = 1000;

async function linkRow(linkId: string) {
  const [row] = await db().select().from(listenLink).where(eq(listenLink.id, linkId));
  if (!row) throw new Error("link not found");
  return row;
}

async function tokenHashesOf(linkId: string) {
  const rows = await db()
    .select({ tokenHash: listenLinkToken.tokenHash })
    .from(listenLinkToken)
    .where(eq(listenLinkToken.listenLinkId, linkId))
    .orderBy(listenLinkToken.issuedAt);
  return rows.map((row) => row.tokenHash);
}

async function sessionsOf(linkId: string) {
  return db().select().from(listenSession).where(eq(listenSession.listenLinkId, linkId));
}

async function eventTypes(sessionId: string) {
  const rows = await db()
    .select({ type: listenEvent.type })
    .from(listenEvent)
    .where(eq(listenEvent.listenSessionId, sessionId))
    .orderBy(listenEvent.id);
  return rows.map((row) => row.type);
}

/** A page render followed by beacons, the way the browser sends them. */
function visit(fixture: ListenFixture, renderedAt = new Date()) {
  const sid = signListenSession(fixture.linkId, renderedAt);
  const sessionId = sid.split(".")[0] ?? "";
  const send = (
    beacon: Partial<Omit<Beacon, "sid">>,
    options: { secondsLater?: number; headers?: Headers; sid?: string } = {},
  ) =>
    acceptBeacon({
      token: fixture.token,
      body: { sid: options.sid ?? sid, visible: true, events: [], listenedMs: 0, ...beacon },
      headers: options.headers ?? browserHeaders(),
      now: new Date(renderedAt.getTime() + (options.secondsLater ?? 1) * SECOND),
    });
  return { sid, sessionId, send };
}

describe("issueListenToken", () => {
  it("stores only the hash and returns the token and URL once", async () => {
    const fixture = await createListenFixture({ state: "not_issued", linkExpiryDays: 14 });
    const now = new Date("2026-12-15T09:00:00Z");
    const issued = await issueListenToken(fixture.workspaceId, fixture.linkId, { now });
    if (!issued.ok) throw new Error(issued.error);

    expect(issued.url).toBe(`http://localhost:3000/l/${issued.token}`);
    expect(issued.expiresAt).toEqual(new Date("2026-12-29T09:00:00Z"));
    const row = await linkRow(fixture.linkId);
    expect(await tokenHashesOf(fixture.linkId)).toEqual([hashListenToken(issued.token)]);
    expect(JSON.stringify(row)).not.toContain(issued.token);
    expect(row.tokenIssuedAt).toEqual(now);
    expect(row.expiresAt).toEqual(issued.expiresAt);
  });

  it("keeps earlier tokens working and never extends the expiry", async () => {
    const fixture = await createListenFixture();
    const before = await linkRow(fixture.linkId);
    expect(await openListenLink(fixture.token)).not.toBeNull();
    const reissued = await issueListenToken(fixture.workspaceId, fixture.linkId);
    if (!reissued.ok) throw new Error(reissued.error);
    expect(await openListenLink(fixture.token)).toMatchObject({ id: fixture.linkId });
    expect(await openListenLink(reissued.token)).toMatchObject({ id: fixture.linkId });
    expect(reissued.expiresAt).toEqual(before.expiresAt);
    expect((await linkRow(fixture.linkId)).expiresAt).toEqual(before.expiresAt);
  });

  it("issues no token for an expired link", async () => {
    const fixture = await createListenFixture({ state: "expired" });
    expect(await issueListenToken(fixture.workspaceId, fixture.linkId)).toEqual({
      ok: false,
      error: "expired",
    });
    expect(await tokenHashesOf(fixture.linkId)).toEqual([hashListenToken(fixture.token)]);
  });

  it("refuses revoked links and links of another workspace", async () => {
    const revoked = await createListenFixture({ state: "revoked" });
    expect(await issueListenToken(revoked.workspaceId, revoked.linkId)).toEqual({
      ok: false,
      error: "revoked",
    });
    const fixture = await createListenFixture({ state: "not_issued" });
    const other = await createWorkspace("Other");
    expect(await issueListenToken(other, fixture.linkId)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("joins the caller's transaction and rolls back with it", async () => {
    const fixture = await createListenFixture({ state: "not_issued" });
    await db()
      .transaction(async (tx) => {
        const issued = await issueListenToken(fixture.workspaceId, fixture.linkId, { tx });
        expect(issued.ok).toBe(true);
        tx.rollback();
      })
      .catch(() => undefined);
    expect(await tokenHashesOf(fixture.linkId)).toEqual([]);
  });
});

describe("closed links", () => {
  it("answer every closed case the same way", async () => {
    const closed = await Promise.all(
      (["expired", "revoked", "not_issued"] as const).map((state) =>
        createListenFixture({ state }),
      ),
    );
    const tokens = [
      ...closed.map((fixture) => fixture.token),
      generateListenToken().token,
      "not-a-token",
      "",
    ];
    for (const token of tokens) {
      expect(await openListenLink(token)).toBeNull();
      expect(await loadListeningPage(token, browserHeaders())).toBeNull();
      expect(await acceptBeacon({ token, body: {}, headers: browserHeaders() })).toBe("ignored");
      expect(
        await submitFeedback({
          token,
          feedback: feedbackInputSchema.parse({ rating: "5" }),
          signedSessionId: null,
          headers: browserHeaders(),
        }),
      ).toEqual({ ok: false, error: "unavailable" });
      expect(
        await startDownload({ token, signedSessionId: null, headers: browserHeaders() }),
      ).toEqual({ ok: false, reason: "unavailable" });
    }
  });
});

describe("loadListeningPage", () => {
  it("shows the recipient's first name only and records nothing", async () => {
    const fixture = await createListenFixture({ contactName: "Avery Quinn" });
    const page = await loadListeningPage(fixture.token, browserHeaders());
    expect(page).toMatchObject({
      firstName: "Avery",
      content: { release: null, artistName: "Nova Lights" },
      tracks: [
        {
          title: "Night Drive",
          version: "Extended Mix",
          player: { kind: "audio", src: `/l/${fixture.token}/audio?link=1` },
          download: "off",
        },
      ],
      feedback: null,
      artistPreview: false,
    });
    expect(JSON.stringify(page)).not.toMatch(/Quinn|example\.com|rlkey|dropbox/);
    expect(await sessionsOf(fixture.linkId)).toEqual([]);
    expect((await linkRow(fixture.linkId)).sessions).toBe(0);
  });

  it("embeds the SoundCloud widget with the track's secret token", async () => {
    const fixture = await createListenFixture({
      stream: { kind: "soundcloud_secret", url: SOUNDCLOUD_SECRET_URL, soundcloudTrackId: "4242" },
    });
    const page = await loadListeningPage(fixture.token, browserHeaders());
    if (page?.tracks[0].player.kind !== "soundcloud")
      throw new Error("expected the SoundCloud widget");
    const src = new URL(page.tracks[0].player.src);
    expect(src.searchParams.get("url")).toBe("https://api.soundcloud.com/tracks/4242");
    expect(src.searchParams.get("secret_token")).toBe("s-SeCrEt42");
  });

  it("offers a download only when the link allows it and a file exists", async () => {
    const off = await createListenFixture();
    expect((await loadListeningPage(off.token, browserHeaders()))?.tracks[0].download).toBe("off");
    const noFile = await createListenFixture({ allowDownload: true, downloadUrl: null });
    expect((await loadListeningPage(noFile.token, browserHeaders()))?.tracks[0].download).toBe(
      "off",
    );
    const on = await createListenFixture({ allowDownload: true });
    expect((await loadListeningPage(on.token, browserHeaders()))?.tracks[0].download).toBe("ready");
  });

  it("recognises the artist's own visit", async () => {
    const fixture = await createListenFixture();
    const page = await loadListeningPage(fixture.token, await memberHeaders(fixture.workspaceId));
    expect(page?.artistPreview).toBe(true);
    // A member of another workspace is just a visitor.
    const outsider = await memberHeaders(await createWorkspace("Other"));
    expect((await loadListeningPage(fixture.token, outsider))?.artistPreview).toBe(false);
  });
});

describe("acceptBeacon: follow-up drafts", () => {
  async function followUpFor(
    fixture: Awaited<ReturnType<typeof createListenFixture>>,
    state: "draft" | "approved",
  ) {
    const [row] = await db()
      .insert(message)
      .values({
        workspaceId: fixture.workspaceId,
        campaignRecipientId: fixture.recipientId,
        kind: "follow_up",
        state,
        body: "Hi Avery\n{{listen_link}}",
      })
      .returning({ id: message.id });
    if (!row) throw new Error("follow-up not created");
    return row.id;
  }
  const exists = async (messageId: string) =>
    (await db().select({ id: message.id }).from(message).where(eq(message.id, messageId)))
      .length === 1;

  it("drops the recipient's unapproved follow-up on the first page view", async () => {
    const fixture = await createListenFixture();
    const draft = await followUpFor(fixture, "draft");
    expect(await visit(fixture).send({ events: ["page_view"] })).toBe("recorded");
    expect(await exists(draft)).toBe(false);
  });

  it("leaves an approved follow-up to the send job's own check", async () => {
    const fixture = await createListenFixture();
    const approved = await followUpFor(fixture, "approved");
    expect(await visit(fixture).send({ events: ["page_view"] })).toBe("recorded");
    expect(await exists(approved)).toBe(true);
  });
});

describe("acceptBeacon: sessions", () => {
  it("creates the session on the first valid page view, never before", async () => {
    const fixture = await createListenFixture();
    const { send, sessionId } = visit(fixture);

    expect(await send({ events: ["page_view"], visible: false })).toBe("ignored");
    expect(await send({ events: ["play_start"] })).toBe("ignored");
    expect(await sessionsOf(fixture.linkId)).toEqual([]);

    expect(await send({ events: ["page_view"] })).toBe("recorded");
    const [session] = await sessionsOf(fixture.linkId);
    expect(session).toMatchObject({ id: sessionId, uaClass: "desktop" });
    // The IP is kept only as a daily HMAC.
    expect(session?.ipHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(session)).not.toContain("203.0.113.9");
    expect(await eventTypes(sessionId)).toEqual(["page_view"]);
    const link = await linkRow(fixture.linkId);
    expect(link.sessions).toBe(1);
    expect(link.firstViewedAt).not.toBeNull();
    expect(link.lastActivityAt).not.toBeNull();
  });

  it("ignores bots, scanners, forged ids, other links' ids and the artist", async () => {
    const fixture = await createListenFixture();
    const other = await createListenFixture();
    const { send } = visit(fixture);
    const pageView = { events: ["page_view" as const] };

    expect(await send(pageView, { headers: browserHeaders({ "user-agent": "curl/8.7.1" }) })).toBe(
      "ignored",
    );
    expect(
      await send(pageView, {
        headers: browserHeaders({
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
        }),
      }),
    ).toBe("ignored");
    expect(await send(pageView, { sid: signListenSession(other.linkId) })).toBe("ignored");
    expect(await send(pageView, { sid: "forged.123.signature" })).toBe("ignored");
    expect(await send(pageView, { headers: await memberHeaders(fixture.workspaceId) })).toBe(
      "ignored",
    );
    expect(await sessionsOf(fixture.linkId)).toEqual([]);
  });

  it("refuses malformed bodies", async () => {
    const fixture = await createListenFixture();
    const sid = signListenSession(fixture.linkId);
    for (const body of [null, "text", { sid, visible: true, events: ["page_view"] }]) {
      expect(await acceptBeacon({ token: fixture.token, body, headers: browserHeaders() })).toBe(
        "ignored",
      );
    }
  });
});

describe("acceptBeacon: events and aggregates", () => {
  it("counts each milestone once per session and keeps the aggregates in step", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send, sessionId } = visit(fixture);

    await send({ events: ["page_view"] });
    await send({ events: ["play_start"] }, { secondsLater: 5 });
    await send({ events: ["play_start", "progress_25"], listenedMs: 75_000 }, { secondsLater: 80 });
    await send(
      { events: ["progress_25", "progress_50"], listenedMs: 150_000 },
      { secondsLater: 155 },
    );

    expect(await eventTypes(sessionId)).toEqual([
      "page_view",
      "play_start",
      "progress_25",
      "progress_50",
    ]);
    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 1,
      plays: 1,
      maxDepthPercent: 50,
      listenedMs: 150_000,
      completedAt: null,
    });
    const [session] = await sessionsOf(fixture.linkId);
    expect(session?.listenedMs).toBe(150_000);

    await send({ events: ["progress_75", "complete"], listenedMs: 300_000 }, { secondsLater: 305 });
    expect(await linkRow(fixture.linkId)).toMatchObject({
      maxDepthPercent: 100,
      listenedMs: 300_000,
    });
    expect((await linkRow(fixture.linkId)).completedAt).not.toBeNull();
  });

  it("shows the share of the track heard, also below the first milestone", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const percent = async () => (await linkRow(fixture.linkId)).maxDepthPercent;
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      { events: ["play_start"], listenedMs: 7000, heard: [[0, 7000, 1]] },
      { secondsLater: 10 },
    );
    expect(await percent()).toBe(2);
    // The same half minute twice is still a tenth of the track.
    await send({ listenedMs: 60_000, heard: [[0, 30_000, 2]] }, { secondsLater: 65 });
    expect(await percent()).toBe(10);
    // A later, shorter visit lowers nothing.
    const later = visit(fixture);
    await later.send({ events: ["page_view"] });
    await later.send(
      { events: ["play_start"], listenedMs: 9000, heard: [[0, 9000, 1]] },
      { secondsLater: 12 },
    );
    expect(await percent()).toBe(10);
  });

  it("is a share of the file that played, not of the length the artist typed", async () => {
    // Typed 3:20, but the file is 6:40.
    const fixture = await createListenFixture({ durationSeconds: 200 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      {
        events: ["play_start"],
        listenedMs: 180_000,
        heard: [[0, 180_000, 1]],
        heardLengthMs: 400_000,
      },
      { secondsLater: 185 },
    );
    expect((await linkRow(fixture.linkId)).maxDepthPercent).toBe(45);
  });

  it("goes on after the listening time reached its limit", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      { events: ["play_start"], listenedMs: 330_000, heard: [[0, 165_000, 2]] },
      { secondsLater: 335 },
    );
    expect((await linkRow(fixture.linkId)).maxDepthPercent).toBe(55);
    // Nothing is added to the listened time any more, but new parts are heard.
    await send(
      {
        listenedMs: 385_000,
        heard: [
          [0, 165_000, 2],
          [165_000, 220_000, 1],
        ],
      },
      { secondsLater: 390 },
    );
    expect(await linkRow(fixture.linkId)).toMatchObject({
      maxDepthPercent: 73,
      listenedMs: 330_000,
    });
  });

  it("does not take a share that was not listened to", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      { events: ["play_start"], listenedMs: 7000, heard: [[0, 200_000, 1]] },
      { secondsLater: 10 },
    );
    expect(await linkRow(fixture.linkId)).toMatchObject({ plays: 1, maxDepthPercent: 0 });
  });

  it("adds up several sessions of one recipient", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const first = visit(fixture);
    await first.send({ events: ["page_view"], listenedMs: 0 });
    await first.send(
      { events: ["play_start", "progress_25"], listenedMs: 75_000 },
      { secondsLater: 76 },
    );
    const second = visit(fixture);
    await second.send({ events: ["page_view"] });
    await second.send({ events: ["play_start"], listenedMs: 30_000 }, { secondsLater: 31 });

    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 2,
      plays: 2,
      maxDepthPercent: 25,
      listenedMs: 105_000,
    });
  });

  it("drops impossible sequences", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });

    // Progress and completion without a play start.
    await send({ events: ["progress_50", "complete"] }, { secondsLater: 200 });
    expect(await eventTypes(sessionId)).toEqual(["page_view"]);

    // More listening than time since the page rendered: no time, and no play.
    await send({ events: ["play_start"], listenedMs: 120_000 }, { secondsLater: 60 });
    expect(await linkRow(fixture.linkId)).toMatchObject({ listenedMs: 0, plays: 0 });

    // Capped at the track length plus 10 %, and never lowered.
    await send({ events: ["play_start"], listenedMs: 900_000 }, { secondsLater: 1000 });
    await send({ listenedMs: 10_000 }, { secondsLater: 1001 });
    expect((await linkRow(fixture.linkId)).listenedMs).toBe(330_000);
    expect((await linkRow(fixture.linkId)).maxDepthPercent).toBe(0);
  });

  it("counts a play only after more than five seconds of listening", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });
    // Pressed play and stopped: an open, not a play.
    await send({ events: ["play_start"], listenedMs: 5000 }, { secondsLater: 10 });
    expect(await eventTypes(sessionId)).toEqual(["page_view"]);
    expect(await linkRow(fixture.linkId)).toMatchObject({ sessions: 1, plays: 0 });
    expect((await linkRow(fixture.linkId)).firstViewedAt).not.toBeNull();

    await send({ events: ["play_start"], listenedMs: 5001 }, { secondsLater: 11 });
    expect(await eventTypes(sessionId)).toEqual(["page_view", "play_start"]);
    expect(await linkRow(fixture.linkId)).toMatchObject({ plays: 1, listenedMs: 5001 });
  });

  it("does not count a seek to the end as listening to the end", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      {
        events: ["play_start", "progress_25", "progress_50", "progress_75", "complete"],
        listenedMs: 12_000,
      },
      { secondsLater: 15 },
    );
    expect(await eventTypes(sessionId)).toEqual(["page_view", "play_start"]);
    expect(await linkRow(fixture.linkId)).toMatchObject({
      maxDepthPercent: 0,
      listenedMs: 12_000,
      completedAt: null,
    });
  });
});

describe("submitFeedback", () => {
  it("creates one feedback per link and edits it afterwards", async () => {
    const fixture = await createListenFixture();
    const { send, sid, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });

    const first = await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({
        rating: "4",
        willPlay: "maybe",
        comment: "Great groove.",
        publicCredit: "on",
        creditName: "DJ Avery",
      }),
      signedSessionId: sid,
      headers: browserHeaders(),
    });
    expect(first).toEqual({ ok: true, created: true });
    // The form's tick covers the words and the rating as well as the name.
    expect(
      await db()
        .select({ credit: feedback.publicCredit, quote: feedback.publicQuote })
        .from(feedback)
        .where(eq(feedback.listenLinkId, fixture.linkId)),
    ).toEqual([{ credit: true, quote: true }]);

    const edit = await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "5", willPlay: "yes" }),
      signedSessionId: sid,
      headers: browserHeaders(),
    });
    expect(edit).toEqual({ ok: true, created: false });

    const rows = await db()
      .select()
      .from(feedback)
      .where(eq(feedback.listenLinkId, fixture.linkId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rating: 5,
      willPlay: "yes",
      comment: null,
      publicCredit: false,
      publicQuote: false,
      creditName: null,
    });
    expect(await eventTypes(sessionId)).toEqual(["page_view", "feedback", "feedback"]);
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.feedback).toMatchObject({
      rating: 5,
    });
  });

  it("saves feedback without a session but adds no event", async () => {
    const fixture = await createListenFixture();
    const result = await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ comment: "Sent without JavaScript." }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect(result).toEqual({ ok: true, created: true });
    expect(
      await db().select().from(listenEvent).where(eq(listenEvent.workspaceId, fixture.workspaceId)),
    ).toEqual([]);
  });

  it("refuses the artist's own submissions", async () => {
    const fixture = await createListenFixture();
    const result = await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "5" }),
      signedSessionId: null,
      headers: await memberHeaders(fixture.workspaceId),
    });
    expect(result).toEqual({ ok: false, error: "preview" });
    expect(await getFeedback(fixture.workspaceId, fixture.linkId)).toBeNull();
  });
});

describe("startDownload", () => {
  it("is off by default", async () => {
    const fixture = await createListenFixture();
    const { sid } = visit(fixture);
    expect(
      await startDownload({
        token: fixture.token,
        signedSessionId: sid,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
  });

  it("needs a download file even when the link allows downloads", async () => {
    const fixture = await createListenFixture({ allowDownload: true, downloadUrl: null });
    expect(
      await startDownload({
        token: fixture.token,
        signedSessionId: null,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
  });

  it("logs the download in the visitor's session, then redirects to a short-lived URL", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const { send, sid, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });

    const started = await startDownload({
      token: fixture.token,
      signedSessionId: sid,
      headers: browserHeaders(),
    });
    if (!started.ok) throw new Error("expected a download");
    expect(started.counted).toBe(true);
    const location = new URL(started.location, "http://localhost:3000");
    expect(location.pathname).toBe(`/l/${fixture.token}/download/file`);
    expect(location.searchParams.get("expires")).toMatch(/^\d+$/);
    expect(started.location).not.toMatch(/dropbox|rlkey/);
    expect(await eventTypes(sessionId)).toEqual(["page_view", "download"]);
    expect((await linkRow(fixture.linkId)).downloads).toBe(1);
  });

  it("serves scanners and sessionless clicks without counting them", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const { sid } = visit(fixture);
    // A valid id whose session no beacon ever created.
    const noSession = await startDownload({
      token: fixture.token,
      signedSessionId: sid,
      headers: browserHeaders(),
    });
    expect(noSession).toMatchObject({ ok: true, counted: false });
    const bot = await startDownload({
      token: fixture.token,
      signedSessionId: sid,
      headers: browserHeaders({ "user-agent": "Slackbot-LinkExpanding 1.0" }),
    });
    expect(bot).toMatchObject({ ok: true, counted: false });
    expect((await linkRow(fixture.linkId)).downloads).toBe(0);
  });
});

describe("listening repositories stay inside their workspace", () => {
  it("never read or write another workspace's link", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const { send, sessionId } = visit(fixture);
    await send({ events: ["page_view"] });
    const other = await createWorkspace("Other");
    const now = new Date();

    expect(await getListenPageContent(other, fixture.linkId)).toBeNull();
    expect(await getLinkTrack(other, fixture.linkId)).toBeNull();
    expect(await getStreamAsset(other, fixture.trackId)).toBeNull();
    expect(await getDownloadAsset(other, fixture.trackId)).toBeNull();
    expect(await getFeedback(other, fixture.linkId)).toBeNull();
    expect(
      await storeListenToken(other, fixture.linkId, { hash: "x".repeat(43), issuedAt: now }),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await saveFeedback(other, fixture.linkId, feedbackInputSchema.parse({ rating: "1" }), {
        sessionId: null,
        now,
      }),
    ).toBeNull();
    expect(
      await recordBeacon(other, fixture.linkId, {
        claim: { sessionId, issuedAt: now },
        beacon: { visible: true, events: ["play_start"], listenedMs: 0 },
        uaClass: "desktop",
        ipHash: null,
        now,
      }),
    ).toMatchObject({ accepted: false });
    expect(await recordDownload(other, fixture.linkId, sessionId, now)).toBe(false);

    const link = await linkRow(fixture.linkId);
    expect(link).toMatchObject({ plays: 0, downloads: 0 });
    expect(await tokenHashesOf(fixture.linkId)).toEqual([hashListenToken(fixture.token)]);
    expect(await db().select().from(feedback).where(eq(feedback.workspaceId, other))).toEqual([]);
  });
});
