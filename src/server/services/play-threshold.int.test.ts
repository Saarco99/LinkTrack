import { describe, expect, it } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { message } from "@/server/db/schema";
import { summarizeCampaignReport } from "@/server/domain/campaign-report";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { countActivity, listLatestActivity } from "@/server/repositories/home";
import { getSentTileCounts, listSentMessages } from "@/server/repositories/sent";
import { acceptBeacon } from "./listening";

const SECOND = 1000;

/** A visit that opens the page and listens for `listenedMs`, as the page reports it. */
async function listen(fixture: ListenFixture, listenedMs: number) {
  const renderedAt = new Date();
  const sid = signListenSession(fixture.linkId, renderedAt);
  const send = (events: string[], ms: number, secondsLater: number) =>
    acceptBeacon({
      token: fixture.token,
      body: { sid, visible: true, events, listenedMs: ms },
      headers: browserHeaders(),
      now: new Date(renderedAt.getTime() + secondsLater * SECOND),
    });
  await send(["page_view"], 0, 1);
  await send(["play_start"], listenedMs, 2 + listenedMs / SECOND);
}

async function delivered(fixture: ListenFixture) {
  await db()
    .insert(message)
    .values({
      workspaceId: fixture.workspaceId,
      campaignRecipientId: fixture.recipientId,
      state: "sent",
      sentAt: new Date(Date.now() - 60 * 60 * SECOND),
    });
  return fixture;
}

describe("a play needs more than five seconds, on every screen", () => {
  it("counts a short listen as an open and a longer one as a play", async () => {
    const pressed = await delivered(await createListenFixture({ contactName: "Avery Quinn" }));
    const { workspaceId, trackId, campaignId } = pressed;
    const listened = await delivered(
      await createListenFixture({
        workspaceId,
        contactName: "Rowan Vale",
        reuse: { trackId, campaignId },
      }),
    );
    await listen(pressed, 5000);
    await listen(listened, 5001);

    // The Sent page: squares, the "Played" filter and each row.
    const tiles = await getSentTileCounts(workspaceId, {});
    expect(tiles).toMatchObject({ opened: 2, played: 1 });
    const playedRows = await listSentMessages(workspaceId, { page: 1, result: "played" });
    expect(playedRows.rows.map((row) => row.contactId)).toEqual([listened.contactId]);

    // The campaign's results.
    const report = await getCampaignReport(workspaceId, campaignId);
    if (!report) throw new Error("expected the campaign report");
    expect(summarizeCampaignReport(report.messages)).toMatchObject({ opened: 2, played: 1 });

    // The dashboard: the squares, over all time and over dates, and the latest activity.
    for (const from of [null, new Date(0)]) {
      const range = { from, before: null };
      expect(await countActivity(workspaceId, "played", range, false)).toBe(1);
      expect(await countActivity(workspaceId, "opened", range, false)).toBe(2);
    }
    const activity = await listLatestActivity(workspaceId);
    expect(activity.filter((item) => item.type === "played")).toHaveLength(1);
    expect(activity.filter((item) => item.type === "opened")).toHaveLength(2);

    // Warmth: opened only, against played.
    const warmth = await contactWarmth(workspaceId, [pressed.contactId, listened.contactId]);
    expect(warmth.get(pressed.contactId)?.score).toBe(25);
    expect(warmth.get(listened.contactId)?.score).toBe(50);
  });
});
