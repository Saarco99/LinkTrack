import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createTrack, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  message,
  reply,
} from "@/server/db/schema";
import { getCampaignReport } from "./campaign-report";
import { listCampaignRecipients } from "./campaigns";
import { getContactTimeline } from "./contact-timeline";
import { listLatestActivity } from "./home";
import { getLastStartedCampaign, getSentTileCounts, listSentMessages } from "./sent";

describe("sent repository", () => {
  it("joins results, filters and paginates within one workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const otherTree = await createFullTree(otherWorkspaceId);
    const sentAt = new Date(Date.now() - 60 * 60 * 1000);
    await db()
      .update(message)
      .set({ state: "sent", sentAt })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, tree.messageId)));
    await db()
      .update(message)
      .set({ state: "sent", sentAt })
      .where(and(eq(message.workspaceId, otherWorkspaceId), eq(message.id, otherTree.messageId)));
    await db()
      .update(listenLink)
      .set({
        firstViewedAt: sentAt,
        plays: 2,
        maxDepthPercent: 75,
        downloads: 1,
      })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, tree.linkId)));

    const failedEmail = `riley-${randomUUID()}@example.com`;
    const [failedContact] = await db()
      .insert(contact)
      .values({
        workspaceId,
        name: "Riley Example",
        email: failedEmail,
        emailNormalized: failedEmail,
      })
      .returning({ id: contact.id });
    if (!failedContact) throw new Error("failed contact fixture insert");
    const [failedRecipient] = await db()
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId: tree.campaignId,
        contactId: failedContact.id,
        channel: "email",
        displayNameSnapshot: "Riley Example",
      })
      .returning({ id: campaignRecipient.id });
    if (!failedRecipient) throw new Error("failed recipient fixture insert");
    const [failedMessage] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: failedRecipient.id,
        state: "failed",
        errorCode: "delivery_unknown",
      })
      .returning({ id: message.id });
    if (!failedMessage) throw new Error("failed message fixture insert");

    const sent = await listSentMessages(workspaceId, { page: 1 });
    expect(sent.total).toBe(2);
    expect(sent.rows[0]).toMatchObject({
      id: failedMessage.id,
      state: "failed",
      errorCode: "delivery_unknown",
      contactName: "Riley Example",
    });
    expect(sent.rows[1]).toMatchObject({
      id: tree.messageId,
      state: "sent",
      firstViewedAt: sentAt,
      plays: 2,
      maxDepthPercent: 75,
      downloads: 1,
      feedbackRating: 5,
      replySnippet: "Sounds great",
    });
    expect((await listSentMessages(workspaceId, { page: 1, result: "replied" })).rows).toHaveLength(
      1,
    );
    expect(
      (await listSentMessages(workspaceId, { page: 1, result: "needs_attention" })).rows,
    ).toHaveLength(1);
    expect(
      (await listSentMessages(otherWorkspaceId, { page: 1 })).rows.map((row) => row.id),
    ).toEqual([otherTree.messageId]);

    expect(await getSentTileCounts(workspaceId, {})).toEqual({
      isSample: false,
      sentMessages: 1,
      sentLast7Days: 1,
      sentLast30Days: 1,
      sentRecipients: 1,
      opened: 1,
      wentToSoundCloud: 0,
      played: 1,
      completed: 0,
      downloaded: 1,
      feedback: 1,
      willPlay: 0,
      replied: 1,
      needsAttention: 1,
      bounced: 0,
      emailsLeftToday: 49,
    });
  });

  it("counts outcomes once per recipient when follow-ups were sent", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const initialSentAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const followUpSentAt = new Date(Date.now() - 60 * 60 * 1000);
    await db()
      .update(message)
      .set({ state: "sent", sentAt: initialSentAt })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, tree.messageId)));
    await db()
      .update(listenLink)
      .set({ firstViewedAt: followUpSentAt, plays: 2 })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, tree.linkId)));

    const others = await db()
      .insert(campaignRecipient)
      .values(
        ["Jules Example", "Robin Example"].map((name) => ({
          workspaceId,
          campaignId: tree.campaignId,
          channel: "email" as const,
          displayNameSnapshot: name,
        })),
      )
      .returning({ id: campaignRecipient.id });
    const [jules, robin] = others;
    if (!jules || !robin) throw new Error("recipient fixture insert failed");
    await db()
      .insert(listenLink)
      .values(others.map((row) => ({ workspaceId, campaignRecipientId: row.id })));
    const sentRows = await db()
      .insert(message)
      .values([
        ...[tree.recipientId, jules.id].map((campaignRecipientId) => ({
          workspaceId,
          campaignRecipientId,
          kind: "follow_up" as const,
          state: "sent" as const,
          sentAt: followUpSentAt,
        })),
        ...[jules.id, robin.id].map((campaignRecipientId) => ({
          workspaceId,
          campaignRecipientId,
          state: "sent" as const,
          sentAt: initialSentAt,
        })),
      ])
      .returning({
        id: message.id,
        kind: message.kind,
        campaignRecipientId: message.campaignRecipientId,
      });
    const idOf = (recipientId: string, kind: "initial" | "follow_up") => {
      const row = sentRows.find(
        (item) => item.campaignRecipientId === recipientId && item.kind === kind,
      );
      if (!row) throw new Error("sent message fixture missing");
      return row.id;
    };
    await db()
      .insert(reply)
      .values({
        workspaceId,
        messageId: idOf(jules.id, "follow_up"),
        source: "manual",
        receivedAt: new Date(),
        snippet: "Will play it Friday",
      });

    await db()
      .insert(feedback)
      .values({ workspaceId, listenLinkId: tree.linkId, comment: "The second drop is perfect." })
      .onConflictDoUpdate({
        target: feedback.listenLinkId,
        set: { comment: "The second drop is perfect." },
      });

    const all = await listSentMessages(workspaceId, { page: 1 });
    expect(all.total).toBe(5);
    // What they wrote is on both of their messages, which lead to the one place it is shown.
    const wrote = all.rows.filter((row) => row.comment !== null);
    expect(wrote.map(({ recipientId, comment }) => ({ recipientId, comment }))).toEqual(
      Array(2).fill({ recipientId: tree.recipientId, comment: "The second drop is perfect." }),
    );
    expect(
      (await getCampaignReport(workspaceId, tree.campaignId))?.messages.find(
        (item) => item.comment !== null,
      )?.recipientId,
    ).toBe(tree.recipientId);
    const ids = async (result: "played" | "not_opened" | "replied") =>
      (await listSentMessages(workspaceId, { page: 1, result })).rows.map((row) => row.id).sort();
    expect(await ids("played")).toEqual([idOf(tree.recipientId, "follow_up")]);
    expect(await ids("not_opened")).toEqual(
      [idOf(jules.id, "follow_up"), idOf(robin.id, "initial")].sort(),
    );
    expect(await ids("replied")).toEqual(
      [idOf(tree.recipientId, "follow_up"), idOf(jules.id, "follow_up")].sort(),
    );
    const replied = await listSentMessages(workspaceId, { page: 1, result: "replied" });
    expect(replied.rows.map((row) => row.replySnippet).sort()).toEqual([
      "Sounds great",
      "Will play it Friday",
    ]);

    // The campaign's own steps call the same messages replied as this page does.
    const listed = (await listSentMessages(workspaceId, { page: 1 })).rows;
    const inCampaign = await listCampaignRecipients(workspaceId, tree.campaignId);
    const repliedHere = inCampaign.filter((row) => row.replied).map((row) => row.messageId);
    expect(repliedHere).toContain(idOf(jules.id, "initial"));
    expect(repliedHere.sort()).toEqual(
      listed
        .filter((row) => row.campaignId === tree.campaignId && row.replyReceivedAt !== null)
        .map((row) => row.id)
        .sort(),
    );

    expect(await getSentTileCounts(workspaceId, {})).toMatchObject({
      sentMessages: 5,
      sentLast7Days: 2,
      sentLast30Days: 5,
      sentRecipients: 3,
      opened: 1,
      played: 1,
      completed: 0,
      feedback: 1,
      replied: 2,
    });
    // The "replied" filter lists each recipient's latest message once.
    expect(await getSentTileCounts(workspaceId, { result: "replied" })).toMatchObject({
      sentMessages: 2,
      sentRecipients: 2,
      replied: 2,
    });
  });

  it("counts the squares over the messages the filters select, in one workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const otherTree = await createFullTree(otherWorkspaceId);
    const sentAt = new Date(Date.now() - 60 * 60 * 1000);
    for (const [scope, messageId] of [
      [workspaceId, tree.messageId],
      [otherWorkspaceId, otherTree.messageId],
    ] as const) {
      await db()
        .update(message)
        .set({ state: "sent", sentAt })
        .where(and(eq(message.workspaceId, scope), eq(message.id, messageId)));
    }
    // Pressed the SoundCloud link only: an open, never a play.
    await db()
      .update(listenLink)
      .set({ firstViewedAt: sentAt, soundcloudOpenedAt: sentAt })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, tree.linkId)));
    await db()
      .update(feedback)
      .set({ willPlay: "yes" })
      .where(and(eq(feedback.workspaceId, workspaceId), eq(feedback.listenLinkId, tree.linkId)));
    await db()
      .update(listenLink)
      .set({ firstViewedAt: sentAt, plays: 3 })
      .where(
        and(eq(listenLink.workspaceId, otherWorkspaceId), eq(listenLink.id, otherTree.linkId)),
      );

    const secondTrackId = await createTrack(workspaceId, "Cold Water");
    const [secondCampaign] = await db()
      .insert(campaign)
      .values({ workspaceId, trackId: secondTrackId, name: "Cold Water promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id });
    if (!secondCampaign) throw new Error("campaign fixture insert failed");
    const recipients = await db()
      .insert(campaignRecipient)
      .values(
        ["Kai Example", "Noor Example"].map((name) => ({
          workspaceId,
          campaignId: secondCampaign.id,
          channel: "email" as const,
          displayNameSnapshot: name,
        })),
      )
      .returning({ id: campaignRecipient.id });
    const [kai, noor] = recipients;
    if (!kai || !noor) throw new Error("recipient fixture insert failed");
    await db().insert(listenLink).values({
      workspaceId,
      campaignRecipientId: kai.id,
      firstViewedAt: sentAt,
      plays: 2,
      maxDepthPercent: 100,
      completedAt: sentAt,
      downloads: 2,
    });
    await db()
      .insert(message)
      .values([
        { workspaceId, campaignRecipientId: kai.id, state: "sent" as const, sentAt },
        { workspaceId, campaignRecipientId: noor.id, state: "failed" as const },
      ]);

    const all = await getSentTileCounts(workspaceId, {});
    expect(all).toMatchObject({
      sentMessages: 2,
      sentRecipients: 2,
      opened: 2,
      wentToSoundCloud: 1,
      played: 1,
      completed: 1,
      downloaded: 1,
      feedback: 1,
      willPlay: 1,
      replied: 1,
      needsAttention: 1,
    });

    expect(await getSentTileCounts(workspaceId, { campaignId: secondCampaign.id })).toMatchObject({
      sentMessages: 1,
      sentRecipients: 1,
      opened: 1,
      wentToSoundCloud: 0,
      played: 1,
      completed: 1,
      downloaded: 1,
      feedback: 0,
      willPlay: 0,
      replied: 0,
      needsAttention: 1,
    });
    expect(await getSentTileCounts(workspaceId, { trackId: tree.trackId })).toMatchObject({
      sentRecipients: 1,
      opened: 1,
      wentToSoundCloud: 1,
      played: 0,
      downloaded: 0,
      willPlay: 1,
      needsAttention: 0,
    });

    const played = await getSentTileCounts(workspaceId, { result: "played" });
    expect(played).toMatchObject({ sentRecipients: 1, played: 1, wentToSoundCloud: 0 });
    expect((await listSentMessages(workspaceId, { page: 1, result: "played" })).total).toBe(
      played.sentMessages,
    );

    const failed = await getSentTileCounts(workspaceId, { state: "failed" });
    expect(failed).toMatchObject({ sentMessages: 0, sentRecipients: 0, needsAttention: 1 });
    // The cap belongs to the email accounts, so the filters leave it alone.
    expect(failed.emailsLeftToday).toBe(all.emailsLeftToday);

    // Another workspace's campaign id selects nothing here, and nothing leaks across.
    expect(
      await getSentTileCounts(otherWorkspaceId, { campaignId: secondCampaign.id }),
    ).toMatchObject({ sentMessages: 0, sentRecipients: 0, played: 0, needsAttention: 0 });
    expect(await getSentTileCounts(otherWorkspaceId, {})).toMatchObject({
      sentRecipients: 1,
      played: 1,
      wentToSoundCloud: 0,
      downloaded: 0,
      needsAttention: 0,
    });

    // A bounced email still went out, and it needs attention.
    await db()
      .update(message)
      .set({ bouncedAt: new Date(), bounceReason: "address_unknown", bounceStatus: "5.1.1" })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, tree.messageId)));
    const bounced = await getSentTileCounts(workspaceId, { result: "bounced" });
    expect(bounced).toMatchObject({ sentMessages: 1, bounced: 1, needsAttention: 1 });
    expect((await getSentTileCounts(workspaceId, {})).bounced).toBe(1);
    expect((await getSentTileCounts(otherWorkspaceId, {})).bounced).toBe(0);
  });

  it("shows message transitions and first-party events newest first on the contact timeline", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const timeline = await getContactTimeline(workspaceId, tree.contactId);
    expect(timeline.map((item) => item.kind).sort()).toEqual(
      ["replied", "feedback", "opened", "release_link", "message_state"].sort(),
    );
    expect(timeline.find((item) => item.kind === "replied")).toMatchObject({
      kind: "replied",
      snippet: "Sounds great",
    });
    expect(timeline.find((item) => item.kind === "feedback")).toMatchObject({
      kind: "feedback",
      rating: 5,
    });
    expect(timeline.map((item) => item.happenedAt.getTime())).toEqual(
      [...timeline.map((item) => item.happenedAt.getTime())].sort((a, b) => b - a),
    );
    expect(await getContactTimeline(await createWorkspace(), tree.contactId)).toEqual([]);
  });

  it("limits the home activity list to this workspace's recent outcomes", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    await createFullTree(await createWorkspace());
    const activity = await listLatestActivity(workspaceId);
    expect(activity).toHaveLength(3);
    expect(activity.map((item) => item.type).sort()).toEqual(["feedback", "opened", "replied"]);
    expect(activity.every((item) => item.messageId === tree.messageId)).toBe(true);
  });

  it("lists each listening event once when the recipient also has a follow-up", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    await db().insert(message).values({
      workspaceId,
      campaignRecipientId: tree.recipientId,
      kind: "follow_up",
      body: "Just checking in",
    });
    const activity = await listLatestActivity(workspaceId);
    expect(activity.map((item) => item.type).sort()).toEqual(["feedback", "opened", "replied"]);
    expect(activity.every((item) => item.messageId === tree.messageId)).toBe(true);
  });

  it("paginates the message list in batches of fifty", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const fixtures = Array.from({ length: 50 }, (_, index) => {
      const email = `fan-${index}-${randomUUID()}@example.com`;
      return {
        workspaceId,
        name: `Fan ${index} Example`,
        email,
        emailNormalized: email,
      };
    });
    const contacts = await db().insert(contact).values(fixtures).returning({ id: contact.id });
    const recipients = await db()
      .insert(campaignRecipient)
      .values(
        contacts.map((row) => ({
          workspaceId,
          campaignId: tree.campaignId,
          contactId: row.id,
          channel: "email" as const,
        })),
      )
      .returning({ id: campaignRecipient.id });
    await db()
      .insert(message)
      .values(
        recipients.map((row) => ({
          workspaceId,
          campaignRecipientId: row.id,
          state: "sent" as const,
          sentAt: new Date(),
        })),
      );

    const firstPage = await listSentMessages(workspaceId, { page: 1 });
    const secondPage = await listSentMessages(workspaceId, { page: 2 });
    expect(firstPage.rows).toHaveLength(50);
    expect(firstPage.total).toBe(51);
    expect(firstPage.pageCount).toBe(2);
    expect(secondPage.rows).toHaveLength(1);
  });

  it("finds the campaign approved last, real ones before the sample, in one workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const otherTree = await createFullTree(otherWorkspaceId);
    // Nothing approved yet: no shortcut.
    expect(await getLastStartedCampaign(workspaceId)).toBeNull();

    const addCampaign = async (name: string, approvedAt: Date | null, isSample = false) => {
      const [row] = await db()
        .insert(campaign)
        .values({
          workspaceId,
          trackId: tree.trackId,
          channelAccountId: tree.channelAccountId,
          name,
          linkExpiryDays: 30,
          isSample,
        })
        .returning({ id: campaign.id });
      if (!row) throw new Error("campaign fixture insert");
      const [recipient] = await db()
        .insert(campaignRecipient)
        .values({
          workspaceId,
          campaignId: row.id,
          contactId: tree.contactId,
          channel: "email",
          displayNameSnapshot: "Avery",
        })
        .returning({ id: campaignRecipient.id });
      if (!recipient) throw new Error("recipient fixture insert");
      await db()
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: recipient.id,
          channelAccountId: tree.channelAccountId,
          body: "Hi",
          ...(approvedAt ? { state: "sent" as const, approvedAt, sentAt: approvedAt } : {}),
        });
      return row.id;
    };
    const hour = 60 * 60 * 1000;
    await addCampaign("Older", new Date(Date.now() - 3 * hour));
    const newest = await addCampaign("Newest", new Date(Date.now() - hour));
    await addCampaign("Still a draft", null);
    await addCampaign("Sample", new Date(), true);
    await db()
      .update(message)
      .set({ state: "sent", approvedAt: new Date(), sentAt: new Date() })
      .where(and(eq(message.workspaceId, otherWorkspaceId), eq(message.id, otherTree.messageId)));

    expect(await getLastStartedCampaign(workspaceId)).toEqual({ id: newest, name: "Newest" });
  });
});
