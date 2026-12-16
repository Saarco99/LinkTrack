import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { campaignRecipient, contact, listenLink, message } from "@/server/db/schema";
import { getContactTimeline } from "./contact-timeline";
import { listLatestActivity } from "./home";
import { getSentStats, listSentMessages } from "./sent";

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

    const stats = await getSentStats(workspaceId);
    expect(stats).toMatchObject({
      sentLast7Days: 1,
      sentLast30Days: 1,
      openRate: 100,
      playRate: 100,
      completionRate: 0,
      feedbackRate: 100,
      replyRate: 100,
      emailsLeftToday: 49,
    });
  });

  it("shows message transitions and first-party events newest first on the contact timeline", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const timeline = await getContactTimeline(workspaceId, tree.contactId);
    expect(timeline.map((item) => item.kind).sort()).toEqual(
      ["replied", "feedback", "opened", "message_state"].sort(),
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
});
