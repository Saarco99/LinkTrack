import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  newIdentifiers,
} from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { campaignRecipient, feedback, listenLink, message } from "@/server/db/schema";
import { contactWarmth } from "./contact-warmth";

// Fictional data only (CLAUDE.md §9).

async function listened(
  recipientId: string,
  activity: { opened?: boolean; plays?: number; depth?: number; completed?: boolean },
): Promise<string> {
  const [row] = await db()
    .update(listenLink)
    .set({
      firstViewedAt: activity.opened ? new Date() : null,
      plays: activity.plays ?? 0,
      maxDepthPercent: activity.depth ?? 0,
      completedAt: activity.completed ? new Date() : null,
    })
    .where(eq(listenLink.campaignRecipientId, recipientId))
    .returning({ id: listenLink.id, workspaceId: listenLink.workspaceId });
  if (!row) throw new Error("no listen link");
  return row.id;
}

describe("contactWarmth", () => {
  it("scores contacts from the links they were sent, per workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const fan = await createContactWith(workspaceId, newIdentifiers());
    const skimmer = await createContactWith(workspaceId, newIdentifiers());
    const neverSent = await createContactWith(workspaceId, newIdentifiers());

    const first = await createDeliveredRecipient(workspaceId, fan);
    await listened(first.recipientId, { opened: true, plays: 2, depth: 100, completed: true });
    const second = await createDeliveredRecipient(workspaceId, skimmer);
    await listened(second.recipientId, { opened: true });

    const warmth = await contactWarmth(workspaceId);
    expect(warmth.get(fan)).toEqual({ score: 100, warm: true, sent: 1, opened: 1, finished: 1 });
    expect(warmth.get(skimmer)).toMatchObject({ score: 25, warm: false, opened: 1 });
    expect(warmth.has(neverSent)).toBe(false);
    expect((await contactWarmth(other)).size).toBe(0);
    expect([...(await contactWarmth(workspaceId, [skimmer])).keys()]).toEqual([skimmer]);
    expect((await contactWarmth(workspaceId, [])).size).toBe(0);
  });

  it("counts a promise to play, and skips links that never went out", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const delivered = await createDeliveredRecipient(workspaceId, contactId);
    const linkId = await listened(delivered.recipientId, { opened: true });
    await db().insert(feedback).values({ workspaceId, listenLinkId: linkId, willPlay: "yes" });

    // A second campaign whose link has no token yet: not sent, so not counted.
    const pending = await createDeliveredRecipient(workspaceId, contactId);
    await db()
      .update(listenLink)
      .set({ tokenIssuedAt: null })
      .where(eq(listenLink.campaignRecipientId, pending.recipientId));

    expect((await contactWarmth(workspaceId)).get(contactId)).toMatchObject({
      score: 100,
      warm: true,
      sent: 1,
    });
  });

  it("counts a link only when its message went out, or the person opened it", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    // The link exists from the moment an email is tried or a message is copied.
    const recipients: string[] = [];
    for (const state of ["failed", "awaiting_manual"] as const) {
      const { recipientId } = await createDeliveredRecipient(workspaceId, contactId);
      await db()
        .update(message)
        .set({ state, sentAt: null })
        .where(eq(message.campaignRecipientId, recipientId));
      recipients.push(recipientId);
    }
    expect((await contactWarmth(workspaceId)).has(contactId)).toBe(false);

    // Copied, sent, never marked as sent: opening it shows that it arrived.
    await listened(recipients[1] ?? "", { opened: true });
    expect((await contactWarmth(workspaceId)).get(contactId)).toMatchObject({
      sent: 1,
      opened: 1,
    });
  });

  it("leaves out recipients whose contact was erased", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId);
    await db()
      .update(campaignRecipient)
      .set({ contactId: null })
      .where(eq(campaignRecipient.id, recipientId));
    expect((await contactWarmth(workspaceId)).size).toBe(0);
  });
});
