import "server-only";
import { and, asc, desc, eq, isNull, notExists, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  listenLinkTrack,
  supportEntry,
  track,
} from "@/server/db/schema";
import type { SupportEntryInput, SupportKind } from "@/server/domain/support-log";

export interface SupportEntryView {
  id: string;
  contactId: string | null;
  /** The contact's current name, else the typed name. */
  who: string;
  /** What the artist typed, when no contact was picked. */
  supporterName: string | null;
  kind: SupportKind;
  outlet: string | null;
  playedOn: string;
  url: string | null;
}

function columnsFrom(input: SupportEntryInput) {
  return {
    contactId: input.contactId ?? null,
    supporterName: input.supporterName ?? null,
    kind: input.kind,
    outlet: input.outlet ?? null,
    playedOn: input.playedOn,
    url: input.url ?? null,
  };
}

const entryColumns = {
  id: supportEntry.id,
  contactId: supportEntry.contactId,
  who: sql<string>`coalesce(${contact.name}, ${supportEntry.supporterName}, '')`,
  supporterName: supportEntry.supporterName,
  kind: supportEntry.kind,
  outlet: supportEntry.outlet,
  playedOn: supportEntry.playedOn,
  url: supportEntry.url,
};

const contactOfEntry = and(
  eq(contact.workspaceId, supportEntry.workspaceId),
  eq(contact.id, supportEntry.contactId),
);

export async function listSupportEntries(
  workspaceId: string,
  trackId: string,
): Promise<SupportEntryView[]> {
  return db()
    .select(entryColumns)
    .from(supportEntry)
    .leftJoin(contact, contactOfEntry)
    .where(and(eq(supportEntry.workspaceId, workspaceId), eq(supportEntry.trackId, trackId)))
    .orderBy(desc(supportEntry.playedOn), desc(supportEntry.createdAt));
}

export async function getSupportEntry(
  workspaceId: string,
  trackId: string,
  entryId: string,
): Promise<SupportEntryView | null> {
  const [row] = await db()
    .select(entryColumns)
    .from(supportEntry)
    .leftJoin(contact, contactOfEntry)
    .where(
      and(
        eq(supportEntry.workspaceId, workspaceId),
        eq(supportEntry.trackId, trackId),
        eq(supportEntry.id, entryId),
      ),
    );
  return row ?? null;
}

export type SupportEntrySaveResult = { ok: true } | { ok: false; error: "not_found" | "contact" };

/**
 * The track and the picked contact must both belong to the workspace, and be
 * real: an entry on sample data would disappear with it.
 */
async function referencesExist(
  workspaceId: string,
  trackId: string,
  contactId: string | undefined,
): Promise<SupportEntrySaveResult> {
  const database = db();
  const [trackRow] = await database
    .select({ id: track.id })
    .from(track)
    .where(
      and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
    );
  if (!trackRow) return { ok: false, error: "not_found" };
  if (contactId === undefined) return { ok: true };
  const [contactRow] = await database
    .select({ id: contact.id })
    .from(contact)
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        eq(contact.id, contactId),
        eq(contact.isSample, false),
      ),
    );
  return contactRow ? { ok: true } : { ok: false, error: "contact" };
}

export async function createSupportEntry(
  workspaceId: string,
  trackId: string,
  input: SupportEntryInput,
): Promise<SupportEntrySaveResult> {
  const checked = await referencesExist(workspaceId, trackId, input.contactId);
  if (!checked.ok) return checked;
  await db()
    .insert(supportEntry)
    .values({ workspaceId, trackId, ...columnsFrom(input) });
  return { ok: true };
}

export async function updateSupportEntry(
  workspaceId: string,
  trackId: string,
  entryId: string,
  input: SupportEntryInput,
): Promise<SupportEntrySaveResult> {
  const checked = await referencesExist(workspaceId, trackId, input.contactId);
  if (!checked.ok) return checked;
  const updated = await db()
    .update(supportEntry)
    .set({ ...columnsFrom(input), updatedAt: new Date() })
    .where(
      and(
        eq(supportEntry.workspaceId, workspaceId),
        eq(supportEntry.trackId, trackId),
        eq(supportEntry.id, entryId),
      ),
    )
    .returning({ id: supportEntry.id });
  return updated.length > 0 ? { ok: true } : { ok: false, error: "not_found" };
}

export async function deleteSupportEntry(workspaceId: string, entryId: string): Promise<boolean> {
  const deleted = await db()
    .delete(supportEntry)
    .where(and(eq(supportEntry.workspaceId, workspaceId), eq(supportEntry.id, entryId)))
    .returning({ id: supportEntry.id });
  return deleted.length > 0;
}

export interface WillPlaySuggestion {
  contactId: string;
  name: string;
  answeredAt: Date;
}

/**
 * Contacts who answered "yes" to "Will you play it?" for this track, sent
 * alone or in a release, and have
 * no support entry for it yet: the artist can log where they played it.
 */
export async function listWillPlaySuggestions(
  workspaceId: string,
  trackId: string,
): Promise<WillPlaySuggestion[]> {
  const rows = await db()
    .select({
      contactId: contact.id,
      name: contact.name,
      answeredAt: sql<Date>`max(${feedback.updatedAt})`.mapWith((value: string | Date) =>
        value instanceof Date ? value : new Date(value),
      ),
    })
    .from(feedback)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, feedback.workspaceId),
        eq(listenLink.id, feedback.listenLinkId),
      ),
    )
    .leftJoin(
      listenLinkTrack,
      and(
        eq(listenLinkTrack.workspaceId, listenLink.workspaceId),
        eq(listenLinkTrack.listenLinkId, listenLink.id),
        eq(listenLinkTrack.trackId, trackId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(feedback.workspaceId, workspaceId),
        or(
          and(eq(campaign.trackId, trackId), eq(feedback.willPlay, "yes")),
          // Inside a release, the answer about this very track.
          eq(listenLinkTrack.willPlay, "yes"),
        ),
        notExists(
          db()
            .select({ one: sql`1` })
            .from(supportEntry)
            .where(
              and(
                eq(supportEntry.workspaceId, contact.workspaceId),
                eq(supportEntry.trackId, trackId),
                eq(supportEntry.contactId, contact.id),
              ),
            ),
        ),
      ),
    )
    .groupBy(contact.id, contact.name)
    .orderBy(desc(sql`max(${feedback.updatedAt})`));
  return rows;
}

export interface ContactChoice {
  id: string;
  name: string;
}

/** Contacts the support form can pick from: real and not archived, by name. */
export async function listContactChoices(workspaceId: string): Promise<ContactChoice[]> {
  return db()
    .select({ id: contact.id, name: contact.name })
    .from(contact)
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        isNull(contact.archivedAt),
        eq(contact.isSample, false),
      ),
    )
    .orderBy(asc(sql`lower(${contact.name})`))
    .limit(5000);
}

/** For the report's support log: rows only, consent is applied in the domain. */
export async function listSupportRows(workspaceId: string, trackId: string) {
  return db()
    .select({
      id: supportEntry.id,
      contactId: supportEntry.contactId,
      supporterName: supportEntry.supporterName,
      kind: supportEntry.kind,
      outlet: supportEntry.outlet,
      playedOn: supportEntry.playedOn,
      url: supportEntry.url,
    })
    .from(supportEntry)
    .where(and(eq(supportEntry.workspaceId, workspaceId), eq(supportEntry.trackId, trackId)));
}
