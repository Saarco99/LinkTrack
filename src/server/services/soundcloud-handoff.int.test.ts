import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  memberHeaders,
  SOUNDCLOUD_SECRET_URL,
  type ListenFixtureOptions,
} from "@tests/integration/listening-fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { signListenSession } from "@/server/crypto/listening";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  listenEvent,
  listenLink,
  listenSession,
  message,
  trackAsset,
} from "@/server/db/schema";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { listLatestActivity } from "@/server/repositories/home";
import { listSentMessages } from "@/server/repositories/sent";
import {
  acceptBeacon,
  loadListeningPage,
  loadSoundCloudHandoff,
  openSoundCloud,
} from "./listening";

// Fictional data only (CLAUDE.md §9).

const SOUNDCLOUD = {
  stream: {
    kind: "soundcloud_secret",
    url: SOUNDCLOUD_SECRET_URL,
    soundcloudTrackId: "4242",
  },
} satisfies ListenFixtureOptions;

async function linkRow(linkId: string) {
  const [row] = await db().select().from(listenLink).where(eq(listenLink.id, linkId));
  if (!row) throw new Error("link not found");
  return row;
}

async function eventsOf(linkId: string) {
  const rows = await db()
    .select({ type: listenEvent.type, sessionId: listenSession.id })
    .from(listenEvent)
    .innerJoin(listenSession, eq(listenSession.id, listenEvent.listenSessionId))
    .where(eq(listenSession.listenLinkId, linkId))
    .orderBy(listenEvent.id);
  return rows;
}

function press(token: string, sid: string, extra: { headers?: Headers; visible?: boolean } = {}) {
  return openSoundCloud({
    token,
    request: { sid, visible: extra.visible ?? true },
    headers: extra.headers ?? browserHeaders(),
  });
}

describe("the SoundCloud hand-off", () => {
  it("answers closed links and tracks without a SoundCloud link the same way", async () => {
    const closed = await Promise.all(
      (["expired", "revoked", "not_issued"] as const).map((state) =>
        createListenFixture({ ...SOUNDCLOUD, state }),
      ),
    );
    const dropboxOnly = await createListenFixture();
    const tokens = [
      ...closed.map((fixture) => fixture.token),
      dropboxOnly.token,
      generateListenToken().token,
      "not-a-token",
    ];
    for (const token of tokens) {
      expect(await loadSoundCloudHandoff(token, null)).toBeNull();
      expect(await press(token, "forged.1.x")).toEqual({ ok: false });
      expect(await openSoundCloud({ token, request: null, headers: browserHeaders() })).toEqual({
        ok: false,
      });
    }
    expect((await loadListeningPage(dropboxOnly.token, browserHeaders()))?.soundcloudLink).toBe(
      false,
    );
  });

  it("renders a session and nothing else, and records nothing on a GET", async () => {
    const fixture = await createListenFixture(SOUNDCLOUD);
    const page = await loadSoundCloudHandoff(fixture.token, null);
    expect(page).toEqual({ sessionId: expect.any(String) });
    expect(JSON.stringify(page)).not.toMatch(/soundcloud\.com|s-SeCrEt42/);
    expect(await eventsOf(fixture.linkId)).toEqual([]);
    expect((await linkRow(fixture.linkId)).firstViewedAt).toBeNull();
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.soundcloudLink).toBe(true);
  });

  it("reuses a session the listening page passed along, and only one of this link", async () => {
    const fixture = await createListenFixture(SOUNDCLOUD);
    const other = await createListenFixture(SOUNDCLOUD);
    const own = signListenSession(fixture.linkId);
    expect(await loadSoundCloudHandoff(fixture.token, own)).toEqual({ sessionId: own });
    const foreign = signListenSession(other.linkId);
    expect((await loadSoundCloudHandoff(fixture.token, foreign))?.sessionId).not.toBe(foreign);
    expect((await loadSoundCloudHandoff(fixture.token, "forged"))?.sessionId).not.toBe("forged");
  });

  it("counts a press as an open, once per session, and never as a play", async () => {
    const fixture = await createListenFixture({ ...SOUNDCLOUD, durationSeconds: 300 });
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));

    expect(await press(fixture.token, sid)).toEqual({
      ok: true,
      url: SOUNDCLOUD_SECRET_URL,
      recorded: true,
    });
    expect(await press(fixture.token, sid)).toEqual({
      ok: true,
      url: SOUNDCLOUD_SECRET_URL,
      recorded: true,
    });
    expect((await eventsOf(fixture.linkId)).map((row) => row.type)).toEqual(["soundcloud_open"]);
    const link = await linkRow(fixture.linkId);
    expect(link).toMatchObject({
      sessions: 1,
      plays: 0,
      maxDepthPercent: 0,
      listenedMs: 0,
      completedAt: null,
    });
    expect(link.firstViewedAt).toBeInstanceOf(Date);
    expect(link.soundcloudOpenedAt).toEqual(link.firstViewedAt);
  });

  it("joins the listening page's visit when pressed there", async () => {
    const fixture = await createListenFixture(SOUNDCLOUD);
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));
    expect(
      await acceptBeacon({
        token: fixture.token,
        body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
        headers: browserHeaders(),
      }),
    ).toBe("recorded");
    const handoff = await loadSoundCloudHandoff(fixture.token, sid);
    expect(await press(fixture.token, handoff?.sessionId ?? "")).toMatchObject({ recorded: true });
    const events = await eventsOf(fixture.linkId);
    expect(events.map((row) => row.type)).toEqual(["page_view", "soundcloud_open"]);
    expect(new Set(events.map((row) => row.sessionId)).size).toBe(1);
    expect((await linkRow(fixture.linkId)).sessions).toBe(1);
  });

  it("opens SoundCloud without counting bots, hidden tabs, forged ids, no-JS and the artist", async () => {
    const fixture = await createListenFixture(SOUNDCLOUD);
    const other = await createListenFixture(SOUNDCLOUD);
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));
    const notCounted = { ok: true, url: SOUNDCLOUD_SECRET_URL, recorded: false };

    for (const agent of [
      "curl/8.7.1",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (compatible; Proofpoint URL Defense)",
    ]) {
      expect(
        await press(fixture.token, sid, { headers: browserHeaders({ "user-agent": agent }) }),
      ).toEqual(notCounted);
    }
    expect(await press(fixture.token, sid, { visible: false })).toEqual(notCounted);
    expect(await press(fixture.token, "forged.123.signature")).toEqual(notCounted);
    expect(await press(fixture.token, signListenSession(other.linkId))).toEqual(notCounted);
    expect(
      await openSoundCloud({ token: fixture.token, request: null, headers: browserHeaders() }),
    ).toEqual(notCounted);
    expect(
      await press(fixture.token, sid, { headers: await memberHeaders(fixture.workspaceId) }),
    ).toEqual(notCounted);
    expect(await eventsOf(fixture.linkId)).toEqual([]);
    expect(await linkRow(fixture.linkId)).toMatchObject({
      sessions: 0,
      firstViewedAt: null,
      soundcloudOpenedAt: null,
    });
  });

  it("prefers the track's private SoundCloud link over a public one", async () => {
    const fixture = await createListenFixture({
      stream: {
        kind: "soundcloud_public",
        url: "https://soundcloud.com/nova-lights/night-drive",
        soundcloudTrackId: "4242",
      },
    });
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));
    expect(await press(fixture.token, sid)).toMatchObject({
      url: "https://soundcloud.com/nova-lights/night-drive",
    });
    await db()
      .insert(trackAsset)
      .values({
        workspaceId: fixture.workspaceId,
        trackId: fixture.trackId,
        kind: "soundcloud_secret",
        purpose: "stream",
        urlEncrypted: encrypt("asset-url", SOUNDCLOUD_SECRET_URL),
        urlDisplay: "redacted",
      });
    expect(await press(fixture.token, sid)).toMatchObject({ url: SOUNDCLOUD_SECRET_URL });
  });

  it('shows as "Went to SoundCloud" with no play on every screen', async () => {
    const fixture = await createListenFixture(SOUNDCLOUD);
    const { workspaceId } = fixture;
    const [recipient] = await db()
      .select({ contactId: campaignRecipient.contactId })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.id, fixture.recipientId));
    if (!recipient?.contactId) throw new Error("fixture has no contact");
    await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: fixture.recipientId,
        state: "sent",
        sentAt: new Date(Date.now() - 60_000),
      });
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));
    expect(await press(fixture.token, sid)).toMatchObject({ recorded: true });

    const { rows } = await listSentMessages(workspaceId, { page: 1 });
    expect(rows[0]).toMatchObject({ plays: 0, maxDepthPercent: 0, completedAt: null });
    expect(rows[0]?.firstViewedAt).toBeInstanceOf(Date);
    expect(rows[0]?.soundcloudOpenedAt).toBeInstanceOf(Date);

    const report = await getCampaignReport(workspaceId, fixture.campaignId);
    expect(report?.messages[0]).toMatchObject({
      opened: true,
      wentToSoundCloud: true,
      plays: 0,
      maxDepthPercent: 0,
      completed: false,
    });

    const timeline = await getContactTimeline(workspaceId, recipient.contactId);
    expect(
      timeline.filter((item) => item.kind !== "message_state").map((item) => item.kind),
    ).toEqual(["went_to_soundcloud"]);
    expect((await listLatestActivity(workspaceId)).map((item) => item.type)).toEqual([
      "soundcloud",
    ]);
  });
});
