import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  auditLog,
  campaignRecipient,
  contact,
  contactDuplicateDismissal,
} from "@/server/db/schema";
import { mergeContacts } from "./contact-merge";
import { findNotContactable, markContactOptedOut } from "./suppression";

// Fictional data only (CLAUDE.md §9).

async function contactRow(workspaceId: string, contactId: string) {
  const [row] = await db()
    .select()
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)));
  return row ?? null;
}

async function recipientOf(recipientId: string) {
  const [row] = await db()
    .select({
      contactId: campaignRecipient.contactId,
      campaignId: campaignRecipient.campaignId,
      displayNameSnapshot: campaignRecipient.displayNameSnapshot,
    })
    .from(campaignRecipient)
    .where(eq(campaignRecipient.id, recipientId));
  if (!row) throw new Error("recipient not found");
  return row;
}

describe("mergeContacts", () => {
  it("folds one contact into the other and moves its campaign history", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const keepIds = newIdentifiers();
    const otherIds = newIdentifiers();
    const keepId = await createContactWith(workspaceId, { email: keepIds.email });
    const otherId = await createContactWith(workspaceId, {
      soundcloud: otherIds.soundcloud,
      instagram: otherIds.instagram,
    });
    await db()
      .update(contact)
      .set({
        tags: ["techno", "radio"],
        soundcloudAvatarUrl: "https://i1.sndcdn.com/avatars-abc-large.jpg",
        doNotContact: true,
      })
      .where(eq(contact.id, otherId));
    await db()
      .update(contact)
      .set({ tags: ["techno"] })
      .where(eq(contact.id, keepId));
    const [a, b] = keepId < otherId ? [keepId, otherId] : [otherId, keepId];
    await db()
      .insert(contactDuplicateDismissal)
      .values({ workspaceId, contactAId: a, contactBId: b });
    const { recipientId } = await createDeliveredRecipient(workspaceId, otherId);

    expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toEqual({
      ok: true,
      movedRecipients: 1,
      unlinkedRecipients: 0,
      optOutCarried: false,
    });

    expect(await contactRow(workspaceId, otherId)).toBeNull();
    expect(await contactRow(workspaceId, keepId)).toMatchObject({
      email: keepIds.email,
      soundcloudUrlNormalized: otherIds.soundcloud,
      soundcloudAvatarUrl: "https://i1.sndcdn.com/avatars-abc-large.jpg",
      instagramHandle: otherIds.instagram,
      tags: ["techno", "radio"],
      doNotContact: true,
    });
    expect((await recipientOf(recipientId)).contactId).toBe(keepId);
    const dismissals = await db()
      .select()
      .from(contactDuplicateDismissal)
      .where(eq(contactDuplicateDismissal.workspaceId, workspaceId));
    expect(dismissals).toEqual([]);
    const audit = await db()
      .select({ action: auditLog.action, entityId: auditLog.entityId, meta: auditLog.meta })
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.action, "contact.merged")));
    expect(audit).toEqual([
      {
        action: "contact.merged",
        entityId: keepId,
        meta: {
          mergedContactId: otherId,
          movedRecipients: 1,
          unlinkedRecipients: 0,
          optOutCarried: false,
        },
      },
    ]);
  });

  it("never leaves one person twice in a campaign", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const keepId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const otherId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const kept = await createDeliveredRecipient(workspaceId, keepId);
    const { campaignId } = await recipientOf(kept.recipientId);
    const [duplicate] = await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId, contactId: otherId, channel: "email" })
      .returning({ id: campaignRecipient.id });
    if (!duplicate) throw new Error("insert returned no row");

    expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
      ok: true,
      movedRecipients: 0,
      unlinkedRecipients: 1,
    });
    expect(await recipientOf(duplicate.id)).toMatchObject({
      contactId: null,
      displayNameSnapshot: "Avery Example",
    });
    expect((await recipientOf(kept.recipientId)).contactId).toBe(keepId);
  });

  it("keeps the stricter opt-out, even when the opted-out address is dropped", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const keepIds = newIdentifiers();
    const otherIds = newIdentifiers();
    const keepId = await createContactWith(workspaceId, { email: keepIds.email });
    const otherId = await createContactWith(workspaceId, { email: otherIds.email });
    await markContactOptedOut(workspaceId, otherId, userId);

    expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
      ok: true,
      optOutCarried: true,
    });
    // The kept address was never opted out itself, but it is now.
    expect((await contactRow(workspaceId, keepId))?.email).toBe(keepIds.email);
    expect((await findNotContactable(workspaceId, [keepId])).get(keepId)).toBe("opted_out");
    expect(await suppressionRows(workspaceId)).toHaveLength(2);
  });

  it("refuses the same contact twice and contacts of another workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const userId = await createUser();
    const mine = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const theirs = await createContactWith(other, { email: newIdentifiers().email });

    expect(await mergeContacts(workspaceId, mine, mine, userId)).toEqual({
      ok: false,
      error: "same_contact",
    });
    expect(await mergeContacts(workspaceId, mine, theirs, userId)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await contactRow(other, theirs)).not.toBeNull();
  });
});
