import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createContact,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  listenEvent,
  listenLink,
  listenSession,
  message,
  reply,
} from "@/server/db/schema";
import { getHomeState } from "./home";

const noon = new Date("2026-12-10T12:00:00.000Z");

function only<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("fixture insert returned no row");
  return row;
}

describe("whether anything on Home is new", () => {
  let workspaceId: string;
  let messageId: string;
  let listenSessionId: string;

  beforeEach(async () => {
    workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const channelAccountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const contactId = await createContact(workspaceId);
    const campaignId = only(
      await db()
        .insert(campaign)
        .values({ workspaceId, trackId, channelAccountId, name: "Promo", linkExpiryDays: 30 })
        .returning({ id: campaign.id }),
    ).id;
    const campaignRecipientId = only(
      await db()
        .insert(campaignRecipient)
        .values({ workspaceId, campaignId, contactId, channel: "email" })
        .returning({ id: campaignRecipient.id }),
    ).id;
    messageId = only(
      await db()
        .insert(message)
        .values({ workspaceId, campaignRecipientId, state: "approved" })
        .returning({ id: message.id }),
    ).id;
    const listenLinkId = only(
      await db()
        .insert(listenLink)
        .values({ workspaceId, campaignRecipientId })
        .returning({ id: listenLink.id }),
    ).id;
    listenSessionId = randomUUID();
    await db().insert(listenSession).values({ id: listenSessionId, workspaceId, listenLinkId });
  });

  const state = (now = noon) => getHomeState(workspaceId, "UTC", now);
  const happens = (type: (typeof listenEvent.$inferInsert)["type"]) =>
    db().insert(listenEvent).values({ workspaceId, listenSessionId, type });

  it("stays the same while nothing happens", async () => {
    const before = await state();
    expect(await state(new Date(noon.getTime() + 60_000))).toBe(before);
    // How far somebody is in a track shows on Sent, not on Home.
    await happens("progress_25");
    expect(await state()).toBe(before);
  });

  it("is another one after each thing that Home shows", async () => {
    const seen = [await state()];
    for (const type of ["page_view", "play_start", "feedback", "download"] as const) {
      await happens(type);
      seen.push(await state());
    }
    await db()
      .insert(reply)
      .values({ workspaceId, messageId, source: "manual", receivedAt: new Date("2026-01-01") });
    seen.push(await state());
    await db()
      .update(message)
      .set({ state: "sent", sentAt: new Date() })
      .where(eq(message.id, messageId));
    seen.push(await state());
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("is another one on the next day, where the artist is", async () => {
    const at = (time: string) => getHomeState(workspaceId, "Asia/Jerusalem", new Date(time));
    expect(await at("2026-12-31T22:00:00.000Z")).not.toBe(await at("2026-12-31T21:59:00.000Z"));
    expect(await at("2026-12-31T22:00:00.000Z")).toBe(await at("2027-01-01T00:30:00.000Z"));
  });

  it("says nothing about another workspace", async () => {
    const otherId = await createWorkspace();
    const before = await getHomeState(otherId, "UTC", noon);
    await happens("play_start");
    expect(await getHomeState(otherId, "UTC", noon)).toBe(before);
  });
});
