import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  reply,
  user,
  workspaceMember,
} from "@/server/db/schema";
import {
  getDailyDigestActivity,
  getDailyDigestPreference,
  listDailyDigestRecipients,
  saveDailyDigestPreference,
} from "./daily-digest";

describe("daily digest repository", () => {
  it("scopes activity and recipients by workspace and preference", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const [owner] = await db()
      .insert(user)
      .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
      .returning({ id: user.id, email: user.email });
    if (!owner) throw new Error("owner insert returned no row");
    await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });

    expect(await getDailyDigestPreference(workspaceId)).toBe(false);
    expect(await listDailyDigestRecipients()).not.toContainEqual(
      expect.objectContaining({ workspaceId }),
    );
    expect(await saveDailyDigestPreference(workspaceId, owner.id, true)).toBe(true);
    expect(await listDailyDigestRecipients()).toContainEqual({
      workspaceId,
      userId: owner.id,
      name: "Nova Lights",
      email: owner.email,
      timeZone: "UTC",
    });

    const trackId = await createTrack(workspaceId, "Night Drive");
    const [campaignRow] = await db()
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Night Drive promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id });
    if (!campaignRow) throw new Error("campaign insert returned no row");
    const [recipient] = await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId: campaignRow.id, channel: "email" })
      .returning({ id: campaignRecipient.id });
    if (!recipient) throw new Error("recipient insert returned no row");
    const [link] = await db()
      .insert(listenLink)
      .values({ workspaceId, campaignRecipientId: recipient.id })
      .returning({ id: listenLink.id });
    if (!link) throw new Error("listen link insert returned no row");

    const start = new Date("2026-12-15T00:00:00Z");
    const end = new Date("2026-12-16T00:00:00Z");
    const eventAt = new Date("2026-12-15T12:00:00Z");
    const sessionId = randomUUID();
    await db().insert(listenSession).values({
      id: sessionId,
      workspaceId,
      listenLinkId: link.id,
      startedAt: eventAt,
    });
    await db()
      .insert(listenEvent)
      .values([
        { workspaceId, listenSessionId: sessionId, type: "page_view", createdAt: eventAt },
        { workspaceId, listenSessionId: sessionId, type: "play_start", createdAt: eventAt },
      ]);
    // The same link opened again in a second session is still one open.
    const returnSessionId = randomUUID();
    await db().insert(listenSession).values({
      id: returnSessionId,
      workspaceId,
      listenLinkId: link.id,
      startedAt: eventAt,
    });
    await db()
      .insert(listenEvent)
      .values([
        { workspaceId, listenSessionId: returnSessionId, type: "page_view", createdAt: eventAt },
        {
          workspaceId,
          listenSessionId: returnSessionId,
          type: "soundcloud_open",
          createdAt: eventAt,
        },
      ]);
    // Feedback given the day before and only edited in the window is not new.
    await db()
      .insert(feedback)
      .values({
        workspaceId,
        listenLinkId: link.id,
        rating: 5,
        willPlay: "yes",
        createdAt: new Date("2026-12-14T20:00:00Z"),
        updatedAt: eventAt,
      });
    const [secondRecipient] = await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId: campaignRow.id, channel: "email" })
      .returning({ id: campaignRecipient.id });
    if (!secondRecipient) throw new Error("recipient insert returned no row");
    const [secondLink] = await db()
      .insert(listenLink)
      .values({ workspaceId, campaignRecipientId: secondRecipient.id })
      .returning({ id: listenLink.id });
    if (!secondLink) throw new Error("listen link insert returned no row");
    const secondSessionId = randomUUID();
    await db().insert(listenSession).values({
      id: secondSessionId,
      workspaceId,
      listenLinkId: secondLink.id,
      startedAt: eventAt,
    });
    await db().insert(listenEvent).values({
      workspaceId,
      listenSessionId: secondSessionId,
      type: "page_view",
      createdAt: eventAt,
    });
    await db().insert(feedback).values({
      workspaceId,
      listenLinkId: secondLink.id,
      rating: 4,
      createdAt: eventAt,
      updatedAt: eventAt,
    });
    // A press on the SoundCloud link alone is an open, never a play.
    const [thirdRecipient] = await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId: campaignRow.id, channel: "email" })
      .returning({ id: campaignRecipient.id });
    if (!thirdRecipient) throw new Error("recipient insert returned no row");
    const [thirdLink] = await db()
      .insert(listenLink)
      .values({ workspaceId, campaignRecipientId: thirdRecipient.id })
      .returning({ id: listenLink.id });
    if (!thirdLink) throw new Error("listen link insert returned no row");
    const thirdSessionId = randomUUID();
    await db().insert(listenSession).values({
      id: thirdSessionId,
      workspaceId,
      listenLinkId: thirdLink.id,
      startedAt: eventAt,
    });
    await db().insert(listenEvent).values({
      workspaceId,
      listenSessionId: thirdSessionId,
      type: "soundcloud_open",
      createdAt: eventAt,
    });
    const [sentMessage] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: recipient.id,
        state: "sent",
        sentAt: eventAt,
      })
      .returning({ id: message.id });
    if (!sentMessage) throw new Error("message insert returned no row");
    await db().insert(reply).values({
      workspaceId,
      messageId: sentMessage.id,
      source: "manual",
      receivedAt: eventAt,
    });

    await expect(getDailyDigestActivity(workspaceId, start, end)).resolves.toEqual({
      opens: 3,
      soundcloud: 2,
      plays: 1,
      feedback: 1,
      replies: 1,
    });
    await expect(getDailyDigestActivity(otherWorkspaceId, start, end)).resolves.toEqual({
      opens: 0,
      soundcloud: 0,
      plays: 0,
      feedback: 0,
      replies: 0,
    });

    expect(await saveDailyDigestPreference(workspaceId, owner.id, false)).toBe(true);
    expect(await getDailyDigestPreference(workspaceId)).toBe(false);
    expect(await listDailyDigestRecipients()).not.toContainEqual(
      expect.objectContaining({ workspaceId }),
    );
  });
});
