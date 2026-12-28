import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { message, releaseTrack } from "@/server/db/schema";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { eraseContact } from "@/server/repositories/contacts";
import { getDailyDigestActivity } from "@/server/repositories/daily-digest";
import { listLatestActivity } from "@/server/repositories/home";
import { listSentMessages } from "@/server/repositories/sent";
import { listWillPlaySuggestions } from "@/server/repositories/support-log";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { loadListeningHeatMap } from "./heat-map";
import { acceptBeacon, submitFeedback, submitWillPlay } from "./listening";
import { buildTrackReport } from "./track-report";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The message that brought the link, as the send job leaves it. */
async function markSent(fixture: ListenFixture) {
  await db()
    .insert(message)
    .values({
      workspaceId: fixture.workspaceId,
      campaignRecipientId: fixture.recipientId,
      toAddress: "someone@example.com",
      state: "sent",
      sentAt: new Date(Date.now() - DAY),
    });
}

const WHOLE = ["play_start", "progress_25", "progress_50", "progress_75", "complete"];

/** One visit that plays each of these tracks (300 s long) for the given time, one after another. */
/** Each play is on a track of the release, or on the single track (null). */
async function listen(
  fixture: ListenFixture,
  plays: readonly (readonly [string | null, number])[],
) {
  const renderedAt = new Date(Date.now() - 60 * MINUTE);
  const sid = signListenSession(fixture.linkId, renderedAt);
  let now = renderedAt.getTime() + 1000;
  const send = (body: Record<string, unknown>) =>
    acceptBeacon({
      token: fixture.token,
      body: { sid, visible: true, events: [], listenedMs: 0, ...body },
      headers: browserHeaders(),
      now: new Date(now),
    });
  await send({ events: ["page_view"] });
  for (const [track, seconds] of plays) {
    now += seconds * 1000;
    const events = WHOLE.slice(0, seconds >= 300 ? 5 : 1 + Math.floor(seconds / 75));
    expect(
      await send({
        events,
        listenedMs: seconds * 1000,
        heard: [[0, seconds * 1000, 1]],
        ...(track === null ? {} : { track }),
      }),
    ).toBe("recorded");
  }
}

const answer = (fixture: ListenFixture, trackId: string, willPlay: "yes" | "maybe" | "no") =>
  submitWillPlay({
    token: fixture.token,
    trackId,
    willPlay,
    signedSessionId: null,
    headers: browserHeaders(),
  });

/** Avery heard the first track whole and some of the second; Mara only the second. */
async function listenedRelease() {
  const avery = await createReleaseFixture();
  const [first = "", second = "", third = ""] = avery.trackIds;
  const mara = await createListenFixture({
    workspaceId: avery.workspaceId,
    reuse: { trackId: first, campaignId: avery.campaignId },
    contactName: "Mara Example",
  });
  await markSent(avery);
  await markSent(mara);
  await listen(avery, [
    [first, 300],
    [second, 150],
  ]);
  await listen(mara, [[second, 75]]);
  await answer(avery, first, "yes");
  await answer(avery, second, "maybe");
  await submitFeedback({
    token: avery.token,
    feedback: feedbackInputSchema.parse({
      rating: "4",
      comment: "Strong first half.",
      favoriteTrack: first,
      publicCredit: "on",
      creditName: "DJ Avery",
    }),
    signedSessionId: null,
    headers: browserHeaders(),
  });
  return { avery, mara, first, second, third, workspaceId: avery.workspaceId };
}

describe("the campaign report of a release", () => {
  it("has every person's numbers per track beside the release's totals", async () => {
    const { avery, workspaceId, first, second, third } = await listenedRelease();
    const report = await getCampaignReport(workspaceId, avery.campaignId);
    expect(report?.releaseTracks?.map((track) => [track.id, track.removed])).toEqual([
      [first, false],
      [second, false],
      [third, false],
    ]);
    const rows = new Map(report?.messages.map((row) => [row.recipientName, row]));
    const averyRow = rows.get("Avery Quinn");
    expect(averyRow).toMatchObject({
      plays: 1,
      maxDepthPercent: 50,
      completed: false,
      feedbackRating: 4,
      feedbackWillPlay: "yes",
      favoriteTrackId: first,
    });
    expect(averyRow?.tracks).toEqual(
      new Map([
        [first, { plays: 1, maxDepthPercent: 100, completed: true, downloads: 0, willPlay: "yes" }],
        [
          second,
          { plays: 1, maxDepthPercent: 50, completed: false, downloads: 0, willPlay: "maybe" },
        ],
      ]),
    );
    expect(rows.get("Mara Example")?.tracks.get(second)).toMatchObject({ maxDepthPercent: 25 });
    expect(await getCampaignReport(await createWorkspace("Other"), avery.campaignId)).toBeNull();
  });

  it("keeps the numbers of a track that left the release", async () => {
    const { avery, workspaceId, first, second, third } = await listenedRelease();
    await db()
      .delete(releaseTrack)
      .where(and(eq(releaseTrack.releaseId, avery.releaseId), eq(releaseTrack.trackId, first)));
    const report = await getCampaignReport(workspaceId, avery.campaignId);
    expect(report?.releaseTracks?.map((track) => [track.id, track.removed])).toEqual([
      [second, false],
      [third, false],
      [first, true],
    ]);
  });

  it("is one line per message on Sent, with the release's title", async () => {
    const { avery, workspaceId } = await listenedRelease();
    const sent = await listSentMessages(workspaceId, { page: 1, releaseId: avery.releaseId });
    expect(sent.total).toBe(2);
    expect(sent.rows.find((row) => row.contactName === "Avery Quinn")).toMatchObject({
      releaseId: avery.releaseId,
      trackId: null,
      plays: 1,
      maxDepthPercent: 50,
    });
  });
});

describe("one track across campaigns and releases", () => {
  it("has a heat map over both, and per campaign", async () => {
    const { avery, workspaceId, second } = await listenedRelease();
    const alone = await createListenFixture({ workspaceId, reuse: { trackId: second } });
    await markSent(alone);
    const renderedAt = new Date(Date.now() - 30 * MINUTE);
    await acceptBeacon({
      token: alone.token,
      body: {
        sid: signListenSession(alone.linkId, renderedAt),
        visible: true,
        events: ["page_view", "play_start", "progress_25"],
        listenedMs: 75_000,
        heard: [[0, 75_000, 1]],
      },
      headers: browserHeaders(),
      now: new Date(renderedAt.getTime() + 80_000),
    });
    const all = await loadListeningHeatMap(workspaceId, second);
    expect(all?.map).toMatchObject({ kind: "ready", listeners: 3 });
    const inRelease = await loadListeningHeatMap(workspaceId, second, avery.campaignId);
    expect(inRelease?.map).toMatchObject({ kind: "not_enough", listeners: 2 });
  });

  it("counts in the track's shared report, without the release's rating or words", async () => {
    const { workspaceId, first, second, third } = await listenedRelease();
    const one = await buildTrackReport(workspaceId, first);
    expect(one?.summary).toEqual({
      sent: 2,
      played: 1,
      completed: 1,
      feedback: 1,
      willPlay: 1,
      rated: 0,
      averageRating: null,
    });
    expect(one?.supporters).toEqual([]);
    expect(JSON.stringify(one)).not.toContain("Strong first half.");
    expect((await buildTrackReport(workspaceId, second))?.summary).toMatchObject({
      sent: 2,
      played: 2,
      completed: 0,
      willPlay: 0,
    });
    expect((await buildTrackReport(workspaceId, third))?.summary).toMatchObject({
      sent: 2,
      played: 0,
      feedback: 0,
    });
  });

  it("suggests people for the support log by their answer for that track", async () => {
    const { avery, workspaceId, first, second } = await listenedRelease();
    expect(await listWillPlaySuggestions(workspaceId, first)).toMatchObject([
      { contactId: avery.contactId, name: "Avery Quinn" },
    ]);
    // The release's best answer is "yes", but not for this track.
    expect(await listWillPlaySuggestions(workspaceId, second)).toEqual([]);
  });
});

describe("a visit that played several tracks", () => {
  it("is one play in the daily digest and one line on Home", async () => {
    const { workspaceId } = await listenedRelease();
    const activity = await getDailyDigestActivity(
      workspaceId,
      new Date(Date.now() - DAY),
      new Date(Date.now() + MINUTE),
    );
    expect(activity).toMatchObject({ opens: 2, plays: 2, feedback: 1 });
    const latest = await listLatestActivity(workspaceId);
    expect(latest.map((row) => row.type).sort()).toEqual([
      "feedback",
      "opened",
      "opened",
      "played",
      "played",
    ]);
    // Each play line names the track of the release that visit played first.
    const playedTracks = latest
      .filter((row) => row.type === "played")
      .map((row) => row.releaseTrackTitle)
      .sort();
    expect(playedTracks).toEqual(["Night Drive", "Slow Tide"]);
    expect(latest.find((row) => row.type === "opened")?.releaseTrackTitle).toBeUndefined();
  });

  it("leaves the track out on Home when the link sends one track", async () => {
    const single = await createListenFixture();
    await markSent(single);
    await listen(single, [[null, 300]]);
    const played = (await listLatestActivity(single.workspaceId)).find(
      (row) => row.type === "played",
    );
    expect(played).toMatchObject({ trackTitle: "Night Drive" });
    expect(played?.releaseTrackTitle).toBeUndefined();
  });
});

describe("the contact's timeline", () => {
  it("says which track of the release it was", async () => {
    const { avery, workspaceId, first } = await listenedRelease();
    const timeline = await getContactTimeline(workspaceId, avery.contactId);
    const played = timeline.filter((entry) => entry.kind === "played");
    expect(played.map((entry) => entry.releaseTrackTitle).sort()).toEqual([
      "Night Drive",
      "Slow Tide",
    ]);
    expect(timeline.find((entry) => entry.kind === "opened")?.releaseTrackTitle).toBeUndefined();
    expect(timeline.find((entry) => entry.kind === "feedback")).toMatchObject({
      rating: 4,
      favoriteTitle: "Night Drive",
      trackAnswers: [
        { title: "Night Drive", willPlay: "yes" },
        { title: "Slow Tide", willPlay: "maybe" },
      ],
    });

    // Erasing the person keeps the anonymous counts and removes their visits.
    const userId = await createUser();
    expect(await eraseContact(workspaceId, avery.contactId, userId)).toBe(true);
    const report = await getCampaignReport(workspaceId, avery.campaignId);
    const erased = report?.messages.find((row) => row.recipientName === "");
    expect(erased?.tracks.get(first)).toMatchObject({ plays: 1, completed: true });
    expect((await loadListeningHeatMap(workspaceId, first))?.map).toMatchObject({ listeners: 0 });
  });
});
