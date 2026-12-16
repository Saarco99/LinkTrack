import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createContact,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, message } from "@/server/db/schema";
import { getHomeSummary } from "./home";

describe("getHomeSummary", () => {
  it("tracks first-send progress from this workspace's data", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    await createTrack(otherWorkspaceId, "A foreign track");

    expect(await getHomeSummary(workspaceId)).toMatchObject({
      tracks: 0,
      contacts: 0,
      hasEmailAccount: false,
      hasWrittenMessage: false,
      hasSentMessage: false,
      latestCampaignId: null,
    });

    const trackId = await createTrack(workspaceId, "Night Drive");
    const contactId = await createContact(workspaceId);
    const channelAccountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const [campaignRow] = await db()
      .insert(campaign)
      .values({
        workspaceId,
        trackId,
        channelAccountId,
        name: "Night Drive promo",
        linkExpiryDays: 30,
      })
      .returning({ id: campaign.id });
    if (!campaignRow) throw new Error("campaign insert returned no row");
    const [recipient] = await db()
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId: campaignRow.id,
        contactId,
        channel: "email",
      })
      .returning({ id: campaignRecipient.id });
    if (!recipient) throw new Error("recipient insert returned no row");
    const [draft] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: recipient.id,
        body: "Hi Avery, listen here: {{listen_link}}",
      })
      .returning({ id: message.id });
    if (!draft) throw new Error("message insert returned no row");

    expect(await getHomeSummary(workspaceId)).toMatchObject({
      tracks: 1,
      contacts: 1,
      hasEmailAccount: true,
      hasWrittenMessage: true,
      hasSentMessage: false,
      latestCampaignId: campaignRow.id,
    });
    expect(await getHomeSummary(otherWorkspaceId)).toMatchObject({
      tracks: 1,
      contacts: 0,
      hasEmailAccount: false,
      hasWrittenMessage: false,
      hasSentMessage: false,
      latestCampaignId: null,
    });

    await db()
      .update(message)
      .set({ state: "sent", sentAt: new Date() })
      .where(eq(message.id, draft.id));

    expect(await getHomeSummary(workspaceId)).toMatchObject({ hasSentMessage: true });
  });
});
