import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  optOutAudit,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  auditLog,
  campaignRecipient,
  contact,
  contactDuplicateDismissal,
  message,
} from "@/server/db/schema";
import { eraseContact } from "@/server/repositories/contacts";
import { mergeContacts } from "./contact-merge";
import { hasOptedOut, optOutByListenToken } from "./opt-out";
import { checkRecipientContactable, findNotContactable, markContactOptedOut } from "./suppression";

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

  it("keeps an opt-out on the WhatsApp number that a merge drops", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const kept = newIdentifiers().whatsapp;
    const dropped = newIdentifiers().whatsapp;
    const keepId = await createContactWith(workspaceId, { whatsapp: kept });
    const otherId = await createContactWith(workspaceId, { whatsapp: dropped });
    await markContactOptedOut(workspaceId, otherId, userId);

    expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
      ok: true,
      optOutCarried: true,
    });
    expect((await contactRow(workspaceId, keepId))?.whatsappNumber).toBe(kept);
    await eraseContact(workspaceId, keepId, userId);
    for (const whatsapp of [kept, dropped]) {
      const again = await createContactWith(workspaceId, { whatsapp });
      expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
    }
  });

  it("carries over only an opt-out of these two people, not one of a shared inbox", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const { email, soundcloud, trackstack } = newIdentifiers();
    // Olive opted out; Mara, on the same label inbox, never did.
    const oliveId = await createContactWith(workspaceId, { ...newIdentifiers(), trackstack });
    await markContactOptedOut(workspaceId, oliveId, userId);
    const listed = await suppressionRows(workspaceId);
    const maraId = await createContactWith(workspaceId, { email });
    const twinId = await createContactWith(workspaceId, { soundcloud, trackstack });

    expect(await mergeContacts(workspaceId, maraId, twinId, userId)).toMatchObject({
      ok: true,
      optOutCarried: false,
    });
    expect(await suppressionRows(workspaceId)).toEqual(listed);
    // Blocked only for as long as the listed inbox is one of her addresses.
    expect((await findNotContactable(workspaceId, [maraId])).get(maraId)).toBe("opted_out");
    await db().update(contact).set({ trackstackInboxUrl: null }).where(eq(contact.id, maraId));
    expect(await findNotContactable(workspaceId, [maraId])).toEqual(new Map());
  });

  it.each(["kept", "other"] as const)(
    "carries over the %s contact's own opt-out made with a shared inbox only",
    async (side) => {
      const workspaceId = await createWorkspace();
      const userId = await createUser();
      const { trackstack, email } = newIdentifiers();
      const optedOutId = await createContactWith(workspaceId, { trackstack });
      await markContactOptedOut(workspaceId, optedOutId, userId);
      const twinId = await createContactWith(workspaceId, { email });
      const [keepId, otherId] = side === "kept" ? [optedOutId, twinId] : [twinId, optedOutId];

      expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
        optOutCarried: true,
      });
      await db().update(contact).set({ trackstackInboxUrl: null }).where(eq(contact.id, keepId));
      expect((await findNotContactable(workspaceId, [keepId])).get(keepId)).toBe("opted_out");
    },
  );

  describe("when both were in one campaign", () => {
    /** Both got the promo; the other contact's entry stays behind, unlinked. */
    async function bothInOneCampaign() {
      const workspaceId = await createWorkspace();
      const userId = await createUser();
      const keep = newIdentifiers();
      const other = newIdentifiers();
      const keepId = await createContactWith(workspaceId, { email: keep.email });
      const otherId = await createContactWith(workspaceId, { email: other.email });
      const kept = await createDeliveredRecipient(workspaceId, keepId, { toAddress: keep.email });
      const behind = await createDeliveredRecipient(workspaceId, otherId, {
        toAddress: other.email,
      });
      const { campaignId } = await recipientOf(kept.recipientId);
      await db()
        .update(campaignRecipient)
        .set({ campaignId })
        .where(eq(campaignRecipient.id, behind.recipientId));
      expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
        unlinkedRecipients: 1,
      });
      return { workspaceId, userId, keepId, otherEmail: other.email, behind };
    }

    it("blocks the address and the person when they unsubscribe from the other's email", async () => {
      const { workspaceId, keepId, otherEmail, behind } = await bothInOneCampaign();

      await optOutByListenToken(behind.token, "unsubscribe_link");

      const again = await createContactWith(workspaceId, { email: otherEmail });
      const stranger = await createContactWith(workspaceId, newIdentifiers());
      expect(await findNotContactable(workspaceId, [again, keepId, stranger])).toEqual(
        new Map([
          [again, "opted_out"],
          [keepId, "opted_out"],
        ]),
      );
    });

    it("confirms the opt-out on the page of the link that stayed behind", async () => {
      const { workspaceId, behind } = await bothInOneCampaign();
      const stranger = await createDeliveredRecipient(
        workspaceId,
        await createContactWith(workspaceId, newIdentifiers()),
      );
      expect(await hasOptedOut(behind.token)).toBe(false);

      await optOutByListenToken(behind.token, "listening_page");
      expect(await hasOptedOut(behind.token)).toBe(true);
      expect(await hasOptedOut(stranger.token)).toBe(false);
    });

    it("still finds the person after they were merged once more", async () => {
      const { workspaceId, userId, keepId, behind } = await bothInOneCampaign();
      const finalId = await createContactWith(workspaceId, { email: newIdentifiers().email });
      expect(await mergeContacts(workspaceId, finalId, keepId, userId)).toMatchObject({ ok: true });

      await optOutByListenToken(behind.token, "unsubscribe_link");
      expect((await findNotContactable(workspaceId, [finalId])).get(finalId)).toBe("opted_out");
    });

    it("blocks only the address when an older merge kept no trace of the person", async () => {
      const { workspaceId, keepId, otherEmail, behind } = await bothInOneCampaign();
      await db()
        .update(campaignRecipient)
        .set({ mergedContactId: null })
        .where(eq(campaignRecipient.id, behind.recipientId));

      for (let press = 0; press < 2; press += 1) {
        await optOutByListenToken(behind.token, "unsubscribe_link");
      }
      expect(await hasOptedOut(behind.token)).toBe(true);

      const again = await createContactWith(workspaceId, { email: otherEmail });
      expect(await findNotContactable(workspaceId, [again, keepId])).toEqual(
        new Map([[again, "opted_out"]]),
      );
      expect(await optOutAudit(workspaceId)).toEqual([
        {
          actorKind: "recipient",
          actorUserId: null,
          action: "contact.opted_out",
          entity: "campaign_recipient",
          entityId: behind.recipientId,
          meta: { source: "unsubscribe_link", channels: ["email"], added: 1 },
        },
      ]);
    });

    it("never sends to the entry that stayed behind", async () => {
      const { workspaceId, behind } = await bothInOneCampaign();
      expect(await checkRecipientContactable(workspaceId, behind.recipientId)).toEqual({
        contactable: false,
        reason: "contact_merged",
      });
    });

    it("erases the entry that stayed behind with the person", async () => {
      const { workspaceId, userId, keepId, behind } = await bothInOneCampaign();
      expect(await eraseContact(workspaceId, keepId, userId)).toBe(true);
      expect(await recipientOf(behind.recipientId)).toMatchObject({
        contactId: null,
        displayNameSnapshot: null,
      });
      const [left] = await db()
        .select({ toAddress: message.toAddress, body: message.body })
        .from(message)
        .where(eq(message.campaignRecipientId, behind.recipientId));
      expect(left).toEqual({ toAddress: null, body: null });
    });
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
