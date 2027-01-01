import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { keyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import { auditLog, campaignRecipient, contact, supportEntry } from "@/server/db/schema";
import { mergeContactRecords } from "@/server/domain/contacts/merge";
import { contactSuppressionIdentifiers, uniqueIdentifiers } from "@/server/domain/suppression";
import { keepFormerTokens } from "@/server/repositories/catalog";
import { lockWaitingEmails, moveWaitingEmails } from "@/server/repositories/message-address";
import { hasOwnOptOut, suppressIdentifiers, type SuppressionOptions } from "./suppression";

export type MergeContactsResult =
  | { ok: true; movedRecipients: number; unlinkedRecipients: number; optOutCarried: boolean }
  | { ok: false; error: "not_found" | "same_contact" };

const mergeColumns = {
  id: contact.id,
  name: contact.name,
  alias: contact.alias,
  role: contact.role,
  email: contact.email,
  emailNormalized: contact.emailNormalized,
  emailBouncedAt: contact.emailBouncedAt,
  soundcloudUrl: contact.soundcloudUrl,
  soundcloudUrlNormalized: contact.soundcloudUrlNormalized,
  soundcloudAvatarUrl: contact.soundcloudAvatarUrl,
  trackstackInboxUrl: contact.trackstackInboxUrl,
  instagramHandle: contact.instagramHandle,
  whatsappNumber: contact.whatsappNumber,
  country: contact.country,
  genres: contact.genres,
  tags: contact.tags,
  tier: contact.tier,
  preferredChannel: contact.preferredChannel,
  labelDemoPolicy: contact.labelDemoPolicy,
  notes: contact.notes,
  doNotContact: contact.doNotContact,
  lastContactedAt: contact.lastContactedAt,
  bellSince: contact.bellSince,
};

/**
 * Folds the `otherId` contact into `keepId`, in one transaction, after the
 * artist confirmed they are one person:
 *
 * - Fields follow `mergeContactRecords`: the kept contact wins, its blanks
 *   are filled, lists combined, "do not contact" and the bell kept if either
 *   had it.
 * - Campaign history moves to the kept contact. Where both were recipients
 *   of the same campaign, the other's entry stays in the campaign under its
 *   name but is unlinked, which also stops it from being sent: one person
 *   never gets the same promo twice. It remembers the kept contact, so an
 *   opt-out from a message it already got still reaches them.
 * - Emails that have not left yet go to the address that stays; one that was
 *   approved for another address needs a new approval.
 * - The stricter opt-out wins: if either opted out themselves (`hasOwnOptOut`),
 *   every identifier of both is suppressed, so dropping an address in the
 *   merge can never undo someone's objection (CLAUDE.md §2.4). Sharing an
 *   inbox with someone who opted out is not such an opt-out.
 */
export async function mergeContacts(
  workspaceId: string,
  keepId: string,
  otherId: string,
  actorUserId: string,
  { ring = keyring() }: SuppressionOptions = {},
): Promise<MergeContactsResult> {
  if (keepId === otherId) return { ok: false, error: "same_contact" };
  return db().transaction(async (tx) => {
    const waiting = await lockWaitingEmails(tx, workspaceId, [keepId, otherId]);
    // One statement locks both rows, so two merges of a pair cannot interleave.
    const rows = await tx
      .select(mergeColumns)
      .from(contact)
      .where(
        and(
          eq(contact.workspaceId, workspaceId),
          inArray(contact.id, [keepId, otherId]),
          // Merging moves history and opt-outs: never between sample and real people.
          eq(contact.isSample, false),
        ),
      )
      .orderBy(contact.id)
      .for("update");
    const keep = rows.find((row) => row.id === keepId);
    const other = rows.find((row) => row.id === otherId);
    if (!keep || !other) return { ok: false, error: "not_found" };

    // Before the other contact is deleted: its own opt-out is looked up by id.
    const ownOptOut = (row: typeof keep) =>
      hasOwnOptOut(tx, workspaceId, row.id, contactSuppressionIdentifiers(row), { ring });
    const optedOut = (await ownOptOut(keep)) || (await ownOptOut(other));
    // The rows carry their id too; mergeContactRecords builds its result
    // field by field, so the id never reaches the update.
    const merged = mergeContactRecords(keep, other);

    // A contact is in a campaign at most once per channel, so only a
    // recipient on the same campaign and channel as the kept one stays behind.
    const keptCampaigns = (
      await tx
        .select({ campaignId: campaignRecipient.campaignId, channel: campaignRecipient.channel })
        .from(campaignRecipient)
        .where(
          and(
            eq(campaignRecipient.workspaceId, workspaceId),
            eq(campaignRecipient.contactId, keepId),
          ),
        )
    ).map((row) => `${row.campaignId}:${row.channel}`);
    const otherRecipients = await tx
      .select({
        id: campaignRecipient.id,
        campaignId: campaignRecipient.campaignId,
        channel: campaignRecipient.channel,
      })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.contactId, otherId),
        ),
      );
    const isShared = (row: (typeof otherRecipients)[number]) =>
      keptCampaigns.includes(`${row.campaignId}:${row.channel}`);
    const shared = otherRecipients.filter(isShared);
    const moving = otherRecipients.filter((row) => !isShared(row));

    if (shared.length > 0) {
      await tx
        .update(campaignRecipient)
        .set({
          contactId: null,
          mergedContactId: keepId,
          displayNameSnapshot: sql`coalesce(${campaignRecipient.displayNameSnapshot}, ${other.name})`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignRecipient.workspaceId, workspaceId),
            inArray(
              campaignRecipient.id,
              shared.map((row) => row.id),
            ),
          ),
        );
    }
    if (moving.length > 0) {
      await tx
        .update(campaignRecipient)
        .set({ contactId: keepId, updatedAt: new Date() })
        .where(
          and(
            eq(campaignRecipient.workspaceId, workspaceId),
            inArray(
              campaignRecipient.id,
              moving.map((row) => row.id),
            ),
          ),
        );
    }

    // Entries that an earlier merge left behind for the other contact.
    await tx
      .update(campaignRecipient)
      .set({ mergedContactId: keepId, updatedAt: new Date() })
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.mergedContactId, otherId),
        ),
      );

    // Support entries go with their contact on delete, so they move first.
    await tx
      .update(supportEntry)
      .set({ contactId: keepId, updatedAt: new Date() })
      .where(and(eq(supportEntry.workspaceId, workspaceId), eq(supportEntry.contactId, otherId)));

    // Their catalog page closes, but the opt-out on it now reaches the kept contact.
    await keepFormerTokens(tx, workspaceId, otherId, keepId);

    // The other contact goes first, so its email or profile can move to the
    // kept one without breaking the unique keys. Dismissed pairs go with it.
    await tx
      .delete(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, otherId)));
    await tx
      .update(contact)
      // The profile may now be the other contact's: a missing picture is worth a new look.
      .set({ ...merged, soundcloudAvatarCheckedAt: null, updatedAt: new Date() })
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, keepId)));
    // The ones left behind are never sent, so they keep what they say.
    const left = new Set(shared.map((row) => row.id));
    await moveWaitingEmails(
      tx,
      workspaceId,
      waiting.filter((email) => !left.has(email.campaignRecipientId)),
      merged.email,
      { actor: "user", actorUserId },
    );

    if (optedOut) {
      await suppressIdentifiers(
        tx,
        workspaceId,
        keepId,
        uniqueIdentifiers([
          ...contactSuppressionIdentifiers(merged),
          ...contactSuppressionIdentifiers(keep),
          ...contactSuppressionIdentifiers(other),
        ]),
        { source: "manual", actor: { kind: "user", userId: actorUserId } },
        ring,
      );
    }

    // Ids and counts only: the audit log never holds contact data.
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "contact.merged",
      entity: "contact",
      entityId: keepId,
      meta: {
        mergedContactId: otherId,
        movedRecipients: moving.length,
        unlinkedRecipients: shared.length,
        optOutCarried: optedOut,
      },
    });
    return {
      ok: true,
      movedRecipients: moving.length,
      unlinkedRecipients: shared.length,
      optOutCarried: optedOut,
    };
  });
}
