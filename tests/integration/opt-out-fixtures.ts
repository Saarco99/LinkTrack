import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  artistProfile,
  auditLog,
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  listenLinkToken,
  message,
  suppression,
  user,
  type DeliveryChannel,
} from "@/server/db/schema";
import { createTrack } from "./fixtures";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("insert returned no row");
  return row;
}

export interface ContactIdentifiers {
  email: string | null;
  soundcloud: string | null;
  trackstack: string | null;
  instagram: string | null;
  whatsapp: string | null;
}

let numbers = 0;

/** From the thousand British numbers set aside for fiction. */
function nextNumber(): string {
  numbers += 1;
  return `+447700900${String(numbers % 1000).padStart(3, "0")}`;
}

/** Unique, already normalized identifiers on every channel. */
export function newIdentifiers(): ContactIdentifiers {
  const id = randomUUID().slice(0, 8);
  return {
    email: `avery-${id}@example.com`,
    soundcloud: `https://soundcloud.com/avery-${id}`,
    trackstack: `https://tstack.link/avery-${id}`,
    instagram: `avery.${id}`,
    whatsapp: nextNumber(),
  };
}

export async function createContactWith(
  workspaceId: string,
  identifiers: Partial<ContactIdentifiers>,
  options: { doNotContact?: boolean } = {},
): Promise<string> {
  return one(
    await db()
      .insert(contact)
      .values({
        workspaceId,
        name: "Avery Example",
        email: identifiers.email ?? null,
        emailNormalized: identifiers.email?.toLowerCase() ?? null,
        soundcloudUrl: identifiers.soundcloud ?? null,
        soundcloudUrlNormalized: identifiers.soundcloud ?? null,
        trackstackInboxUrl: identifiers.trackstack ?? null,
        instagramHandle: identifiers.instagram ?? null,
        whatsappNumber: identifiers.whatsapp ?? null,
        doNotContact: options.doNotContact ?? false,
      })
      .returning({ id: contact.id }),
  ).id;
}

export async function createUser(): Promise<string> {
  return one(
    await db()
      .insert(user)
      .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
      .returning({ id: user.id }),
  ).id;
}

export async function setArtistName(workspaceId: string, displayName: string): Promise<void> {
  await db().insert(artistProfile).values({ workspaceId, displayName });
}

/**
 * A campaign recipient with one delivered message and a listening link whose
 * token is returned, as the send job will leave them.
 */
export async function createDeliveredRecipient(
  workspaceId: string,
  contactId: string,
  options: {
    channel?: DeliveryChannel;
    toAddress?: string | null;
    expiresAt?: Date | null;
    revokedAt?: Date | null;
  } = {},
): Promise<{ recipientId: string; token: string }> {
  const database = db();
  const trackId = await createTrack(workspaceId);
  const campaignId = one(
    await database
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id }),
  ).id;
  const recipientId = one(
    await database
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId,
        contactId,
        channel: options.channel ?? "email",
        displayNameSnapshot: "Avery",
      })
      .returning({ id: campaignRecipient.id }),
  ).id;
  await database.insert(message).values({
    workspaceId,
    campaignRecipientId: recipientId,
    toAddress: options.toAddress ?? null,
    openedAddresses:
      options.channel !== undefined && options.channel !== "email" && options.toAddress
        ? [options.toAddress]
        : null,
    body: "Hi Avery",
    state: "sent",
    sentAt: new Date(),
  });
  const { token, hash } = generateListenToken();
  const [link] = await database
    .insert(listenLink)
    .values({
      workspaceId,
      campaignRecipientId: recipientId,
      tokenIssuedAt: new Date(),
      expiresAt:
        options.expiresAt === undefined ? new Date(Date.now() + 86_400_000) : options.expiresAt,
      revokedAt: options.revokedAt ?? null,
    })
    .returning({ id: listenLink.id });
  if (!link) throw new Error("listen link not created");
  await database
    .insert(listenLinkToken)
    .values({ workspaceId, listenLinkId: link.id, tokenHash: hash, issuedAt: new Date() });
  return { recipientId, token };
}

export async function suppressionRows(workspaceId: string) {
  return db()
    .select({
      channel: suppression.channel,
      source: suppression.source,
      valueEncrypted: suppression.valueEncrypted,
      valueHmac: suppression.valueHmac,
    })
    .from(suppression)
    .where(eq(suppression.workspaceId, workspaceId));
}

export async function optOutAudit(workspaceId: string) {
  return (
    await db()
      .select({
        actorKind: auditLog.actorKind,
        actorUserId: auditLog.actorUserId,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        meta: auditLog.meta,
      })
      .from(auditLog)
      .where(eq(auditLog.workspaceId, workspaceId))
  ).filter((row) => row.action === "contact.opted_out");
}
