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
      preferredVersion: "Dub Mix",
      comment: "Yes",
      commentQuestion: "Would you like to sign it?",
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
          wentToSoundCloud: false,
          plays: 2,
          maxDepthPercent: 100,
          completed: true,
          gaveFeedback: true,
          feedbackRating: 5,
          feedbackWillPlay: "yes",
          preferredVersion: "Dub Mix",
          comment: "Yes",
          commentQuestion: "Would you like to sign it?",
          replied: true,
          bounceReason: null,
        },
      ],
    });
    expect(summarizeCampaignReport(report?.messages ?? [])).toEqual({
      sent: 1,
      opened: 1,
      wentToSoundCloud: 0,
      played: 1,
      completed: 1,
      feedback: 1,
      replied: 1,
      downloaded: null,
      bounced: 0,
    });
    expect(await getCampaignReport(otherWorkspaceId, campaignRow.id)).toBeNull();
    expect(await getCampaignReport(workspaceId, randomUUID())).toBeNull();
  });

  it("counts a reply to the follow-up as a reply from the recipient", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId, "Night Drive");
    const [campaignRow] = await db()
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Night Drive promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id });
    if (!campaignRow) throw new Error("campaign insert returned no row");
    const recipients = await db()
      .insert(campaignRecipient)
      .values(
        ["Mara Example", "Jules Example"].map((name) => ({
          workspaceId,
          campaignId: campaignRow.id,
          channel: "email" as const,
          displayNameSnapshot: name,
        })),
      )
      .returning({ id: campaignRecipient.id });
    const sentAt = new Date("2026-12-01T12:00:00Z");
    const followUpSentAt = new Date("2026-12-08T12:00:00Z");
    const messages = await db()
      .insert(message)
      .values(
        recipients.flatMap((recipient) => [
          { workspaceId, campaignRecipientId: recipient.id, state: "sent" as const, sentAt },
          {
            workspaceId,
            campaignRecipientId: recipient.id,
            kind: "follow_up" as const,
            state: "sent" as const,
            sentAt: followUpSentAt,
          },
        ]),
      )
      .returning({
        id: message.id,
        kind: message.kind,
        campaignRecipientId: message.campaignRecipientId,
      });
    const repliedFollowUp = messages.find(
      (row) => row.kind === "follow_up" && row.campaignRecipientId === recipients[0]?.id,
    );
    if (!repliedFollowUp) throw new Error("follow-up insert returned no row");
    await db().insert(reply).values({
      workspaceId,
      messageId: repliedFollowUp.id,
      source: "manual",
      receivedAt: followUpSentAt,
    });

    const report = await getCampaignReport(workspaceId, campaignRow.id);
    expect(report?.messages.map((row) => [row.recipientName, row.replied]).sort()).toEqual([
      ["Jules Example", false],
      ["Mara Example", true],
    ]);
  });
});
