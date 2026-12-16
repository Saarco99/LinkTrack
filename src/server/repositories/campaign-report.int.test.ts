import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenLink,
  message,
  reply,
} from "@/server/db/schema";
import { summarizeCampaignReport } from "@/server/domain/campaign-report";
import { getCampaignReport } from "./campaign-report";

describe("campaign report repository", () => {
  it("returns campaign outcomes and refuses cross-workspace access", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId, "Night Drive");
    const [campaignRow] = await db()
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Night Drive promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id });
    if (!campaignRow) throw new Error("campaign insert returned no row");

    const [recipient] = await db()
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId: campaignRow.id,
        channel: "email",
        displayNameSnapshot: "Mara Example",
      })
      .returning({ id: campaignRecipient.id });
    if (!recipient) throw new Error("recipient insert returned no row");
    const sentAt = new Date("2026-12-15T12:00:00Z");
    const [sentMessage] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: recipient.id,
        state: "sent",
        sentAt,
      })
      .returning({ id: message.id });
    if (!sentMessage) throw new Error("message insert returned no row");
    const [link] = await db()
      .insert(listenLink)
      .values({
        workspaceId,
        campaignRecipientId: recipient.id,
        firstViewedAt: sentAt,
        plays: 2,
        maxDepthPercent: 100,
        completedAt: sentAt,
      })
      .returning({ id: listenLink.id });
    if (!link) throw new Error("listen link insert returned no row");
    await db().insert(feedback).values({
      workspaceId,
      listenLinkId: link.id,
      rating: 5,
      willPlay: "yes",
    });
    await db().insert(reply).values({
      workspaceId,
      messageId: sentMessage.id,
      source: "manual",
      receivedAt: sentAt,
    });

    const report = await getCampaignReport(workspaceId, campaignRow.id);
    expect(report).toMatchObject({
      id: campaignRow.id,
      name: "Night Drive promo",
      trackTitle: "Night Drive",
      messages: [
        {
          id: sentMessage.id,
          recipientName: "Mara Example",
          state: "sent",
          sentAt,
          opened: true,
          plays: 2,
          maxDepthPercent: 100,
          completed: true,
          gaveFeedback: true,
          feedbackRating: 5,
          feedbackWillPlay: "yes",
          replied: true,
        },
      ],
    });
    expect(summarizeCampaignReport(report?.messages ?? [])).toEqual({
      sent: 1,
      opened: 1,
      played: 1,
      completed: 1,
      feedback: 1,
      replied: 1,
    });
    expect(await getCampaignReport(otherWorkspaceId, campaignRow.id)).toBeNull();
    expect(await getCampaignReport(workspaceId, randomUUID())).toBeNull();
  });
});
