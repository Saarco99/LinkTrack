import "server-only";
import {
  and,
  arrayContains,
  asc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { keyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import { pageWindow, type PageWindow } from "@/lib/pages";
import { pgConstraintName, pgErrorCode, PG_UNIQUE_VIOLATION } from "@/server/db/errors";
import {
  auditLog,
  campaign,
  campaignRecipient,
  contact,
  downloadMark,
  feedback,
  feedbackAnswer,
  listenLink,
  listenSession,
  message,
  reply,
  soundcloudSignal,
} from "@/server/db/schema";
import { contactAddressOn, isAssistedChannel, openedAddress } from "@/server/domain/assisted-queue";
import type { ContactInput } from "@/server/domain/contacts/contact-input";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import type { ExportedContact } from "@/server/domain/contacts/csv-export";
import type { ExistingContactKeys } from "@/server/domain/contacts/csv-import";
import { mayHaveArrived } from "@/server/domain/message-state";
import {
  addressesByLink,
  addressesForCatalog,
  contactSuppressionIdentifiers,
  deliveredIdentifiers,
  uniqueIdentifiers,
  type DeliveredAddress,
  type SuppressionIdentifier,
} from "@/server/domain/suppression";
import {
  hasOwnOptOut,
  keepOptOutAfterErasure,
  keepOptOutOnEntries,
  suppressIdentifiers,
  type SuppressionWriter,
} from "@/server/services/suppression";
import { deliveryFacts } from "./campaigns";
import { lockCatalogTokens } from "./catalog";
import { lockWaitingEmails, moveWaitingEmails } from "./message-address";
import type { Executor } from "./messages";
import { numberSearch } from "./number-search";
import { containsPattern } from "./contains";

export interface ContactSummary {
  id: string;
  name: string;
  alias: string | null;
  role: ContactRole;
  email: string | null;
  soundcloudUrl: string | null;
  soundcloudAvatarUrl: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
  genres: string[];
  tags: string[];
  tier: "A" | "B" | "C" | null;
  doNotContact: boolean;
  lastContactedAt: Date | null;
  isSample: boolean;
}

export interface ContactDetails extends Omit<
  ContactInput,
  "emailNormalized" | "soundcloudUrlNormalized"
> {
  id: string;
  soundcloudAvatarUrl: string | null;
  lastContactedAt: Date | null;
  /** "Tell me when they listen". */
  hasBell: boolean;
  /** The last email to this address bounced: it does not exist. */
  emailBouncedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  isSample: boolean;
}

/**
 * What a save writes. The SoundCloud picture is not part of the form's
 * input: it comes from a lookup. Left out, an update keeps the stored one.
 */
export type ContactRecord = ContactInput & { soundcloudAvatarUrl?: string | null };

export interface ContactListFilter {
  archived: boolean;
  /** Matched anywhere in the name, alias, email, SoundCloud, Trackstack, Instagram or WhatsApp fields. */
  query?: string;
  tag?: string;
  genre?: string;
  role?: ContactRole;
  /** Only these contacts, such as the warm ones. */
  ids?: readonly string[];
  /** These contacts first, in this order, then the rest by name. */
  rankedIds?: readonly string[];
  /** One page of the list. Left out, everyone is returned. */
  page?: number;
  /** By name (the default), or most recently contacted first. Ranked ids still come first. */
  sort?: "name" | "lastContacted";
  /** `false` leaves out the made-up sample contacts. Left out, they are listed. */
  samples?: boolean;
}

export const CONTACTS_PAGE_SIZE = 50;

/** Field whose unique key a save broke: the workspace already has that contact. */
export type DuplicateField = "email" | "soundcloudUrl";

export type ContactSaveResult =
  /** `heldEmails`: approved emails that are drafts again, because the address changed. */
  | { ok: true; id: string; heldEmails?: number }
  | { ok: false; error: "duplicate"; field: DuplicateField }
  | { ok: false; error: "not_found" };

const DUPLICATE_CONSTRAINTS: Record<string, DuplicateField> = {
  contact_workspace_id_email_normalized_key: "email",
  contact_workspace_id_soundcloud_url_normalized_key: "soundcloudUrl",
};

/** `null` unless the error is a unique violation on a contact's de-duplication key. */
function duplicateFieldOf(error: unknown): DuplicateField | null {
  if (pgErrorCode(error) !== PG_UNIQUE_VIOLATION) return null;
  return DUPLICATE_CONSTRAINTS[pgConstraintName(error) ?? ""] ?? null;
}

/** Every column the form owns; an update writes them all, so blanks clear values. */
function columnsFrom(input: ContactRecord) {
  // The picture belongs to the profile: no profile, no picture.
  const avatar =
    input.soundcloudUrl === null
      ? { soundcloudAvatarUrl: null }
      : input.soundcloudAvatarUrl === undefined
        ? {}
        : { soundcloudAvatarUrl: input.soundcloudAvatarUrl };
  return {
    ...avatar,
    // Saved again, perhaps with another profile: a missing picture is worth a new look.
    soundcloudAvatarCheckedAt: null,
    name: input.name,
    alias: input.alias,
    role: input.role,
    email: input.email,
    emailNormalized: input.emailNormalized,
    soundcloudUrl: input.soundcloudUrl,
    soundcloudUrlNormalized: input.soundcloudUrlNormalized,
    trackstackInboxUrl: input.trackstackInboxUrl,
    instagramHandle: input.instagramHandle,
    whatsappNumber: input.whatsappNumber,
    country: input.country,
    genres: input.genres,
    tags: input.tags,
    tier: input.tier,
    preferredChannel: input.preferredChannel,
    labelDemoPolicy: input.labelDemoPolicy,
    notes: input.notes,
    doNotContact: input.doNotContact,
  };
}

/** The filter's conditions, or `null` when it can match nobody. */
function listConditions(workspaceId: string, filter: ContactListFilter): SQL[] | null {
  const conditions: SQL[] = [
    eq(contact.workspaceId, workspaceId),
    filter.archived ? isNotNull(contact.archivedAt) : isNull(contact.archivedAt),
  ];
  const query = filter.query?.trim();
  if (query) {
    const pattern = containsPattern(query);
    const matches = or(
      ilike(contact.name, pattern),
      ilike(contact.alias, pattern),
      ilike(contact.email, pattern),
      ilike(contact.soundcloudUrl, pattern),
      ilike(contact.trackstackInboxUrl, pattern),
      ilike(contact.instagramHandle, pattern),
      numberSearch(query),
    );
    if (matches) conditions.push(matches);
  }
  // Tags are stored lowercase (normalizeLabels), so the filter is too.
  if (filter.tag) conditions.push(arrayContains(contact.tags, [filter.tag.toLowerCase()]));
  if (filter.genre) conditions.push(arrayContains(contact.genres, [filter.genre.toLowerCase()]));
  if (filter.role) conditions.push(eq(contact.role, filter.role));
  if (filter.samples === false) conditions.push(eq(contact.isSample, false));
  if (filter.ids !== undefined) {
    if (filter.ids.length === 0) return null;
    conditions.push(inArray(contact.id, [...filter.ids]));
  }
  return conditions;
}

/** The list's order: ranked ids first, then the chosen sort, then by name. */
function listOrder(filter: ContactListFilter): SQL[] {
  // One text parameter however long the ranking is; the ids are uuids from
  // the database, so the split cannot be fooled by a comma.
  const ranked =
    filter.rankedIds && filter.rankedIds.length > 0
      ? [
          asc(
            sql`array_position(string_to_array(${filter.rankedIds.join(",")}, ',')::uuid[], ${contact.id})`,
          ),
        ]
      : [];
  // array_position is null for unranked contacts, and ascending order puts nulls last.
  return [
    ...ranked,
    ...(filter.sort === "lastContacted" ? [sql`${contact.lastContactedAt} desc nulls last`] : []),
    asc(sql`lower(${contact.name})`),
    asc(contact.id),
  ];
}

export async function listContacts(
  workspaceId: string,
  filter: ContactListFilter,
): Promise<{ contacts: ContactSummary[]; pages: PageWindow }> {
  const conditions = listConditions(workspaceId, filter);
  if (conditions === null) return { contacts: [], pages: pageWindow(0, 1, CONTACTS_PAGE_SIZE) };

  const pages =
    filter.page === undefined
      ? null
      : pageWindow(await db().$count(contact, and(...conditions)), filter.page, CONTACTS_PAGE_SIZE);
  const select = db()
    .select({
      id: contact.id,
      name: contact.name,
      alias: contact.alias,
      role: contact.role,
      email: contact.email,
      soundcloudUrl: contact.soundcloudUrl,
      soundcloudAvatarUrl: contact.soundcloudAvatarUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
      genres: contact.genres,
      tags: contact.tags,
      tier: contact.tier,
      doNotContact: contact.doNotContact,
      lastContactedAt: contact.lastContactedAt,
      isSample: contact.isSample,
    })
    .from(contact)
    .where(and(...conditions))
    .orderBy(...listOrder(filter))
    .$dynamic();
  if (pages)
    return { contacts: await select.limit(CONTACTS_PAGE_SIZE).offset(pages.offset), pages };
  const contacts = await select;
  return { contacts, pages: pageWindow(contacts.length, 1, Math.max(1, contacts.length)) };
}

/** A contact with every field the CSV export writes, before its opt-out status is looked up. */
export type ContactForExport = Omit<ExportedContact, "optedOut"> & { id: string };

/**
 * Everyone the filter matches, in the list's order, with every field the CSV
 * import reads. Sample contacts are made up, so they are never exported, and
 * erased contacts no longer exist.
 */
export async function listContactsForExport(
  workspaceId: string,
  filter: Omit<ContactListFilter, "page" | "samples">,
): Promise<ContactForExport[]> {
  const conditions = listConditions(workspaceId, { ...filter, samples: false });
  if (conditions === null) return [];
  return db()
    .select({
      id: contact.id,
      name: contact.name,
      alias: contact.alias,
      role: contact.role,
      email: contact.email,
      soundcloudUrl: contact.soundcloudUrl,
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
      hasBell: sql<boolean>`${contact.bellSince} is not null`,
    })
    .from(contact)
    .where(and(...conditions))
    .orderBy(...listOrder(filter));
}

/** How many contacts the export of this filter would hold. */
export async function countContactsForExport(
  workspaceId: string,
  filter: Omit<ContactListFilter, "page" | "samples" | "rankedIds" | "sort">,
): Promise<number> {
  const conditions = listConditions(workspaceId, { ...filter, samples: false });
  if (conditions === null) return 0;
  return db().$count(contact, and(...conditions));
}

/** The audit entry says that a file was made and how big it was, never who was in it. */
export async function recordContactExport(
  workspaceId: string,
  actorUserId: string,
  meta: { contacts: number; filtered: boolean; archived: boolean },
): Promise<void> {
  await db().insert(auditLog).values({
    workspaceId,
    actorKind: "user",
    actorUserId,
    action: "contacts.exported",
    entity: "contact",
    meta,
  });
}

/** Tags in use on active contacts, for the list filter. */
export async function listContactTags(workspaceId: string): Promise<string[]> {
  const tag = sql<string>`unnest(${contact.tags})`.as("tag");
  const rows = await db()
    .selectDistinct({ tag })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), isNull(contact.archivedAt)))
    .orderBy(asc(sql`tag`));
  return rows.map((row) => row.tag);
}

/** Genres in use on active contacts, for the list filter. */
export async function listContactGenres(workspaceId: string): Promise<string[]> {
  const genre = sql<string>`unnest(${contact.genres})`.as("genre");
  const rows = await db()
    .selectDistinct({ genre })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), isNull(contact.archivedAt)))
    .orderBy(asc(sql`genre`));
  return rows.map((row) => row.genre);
}

export async function getContact(
  workspaceId: string,
  contactId: string,
): Promise<ContactDetails | null> {
  const [row] = await db()
    .select({
      id: contact.id,
      name: contact.name,
      alias: contact.alias,
      role: contact.role,
      email: contact.email,
      soundcloudUrl: contact.soundcloudUrl,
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
      hasBell: sql<boolean>`${contact.bellSince} is not null`,
      lastContactedAt: contact.lastContactedAt,
      emailBouncedAt: contact.emailBouncedAt,
      archivedAt: contact.archivedAt,
      createdAt: contact.createdAt,
      isSample: contact.isSample,
    })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)));
  return row ?? null;
}

export async function createContact(
  workspaceId: string,
  input: ContactRecord,
): Promise<ContactSaveResult> {
  try {
    const [row] = await db()
      .insert(contact)
      .values({ workspaceId, ...columnsFrom(input) })
      .returning({ id: contact.id });
    if (!row) throw new Error("contact insert returned no row");
    return { ok: true, id: row.id };
  } catch (error) {
    const field = duplicateFieldOf(error);
    if (field) return { ok: false, error: "duplicate", field };
    throw error;
  }
}

const identifierColumns = {
  emailNormalized: contact.emailNormalized,
  soundcloudUrlNormalized: contact.soundcloudUrlNormalized,
  trackstackInboxUrl: contact.trackstackInboxUrl,
  instagramHandle: contact.instagramHandle,
  whatsappNumber: contact.whatsappNumber,
};

/**
 * Puts an opted-out contact's identifiers on the opt-out list before an edit
 * or erasure drops one. An identifier added after the opt-out is not on it
 * yet, and is blocked only for as long as the contact has a listed one too.
 * Only for the contact's own opt-out (`hasOwnOptOut`): neither a shared
 * address someone else opted out with nor the artist's "do not contact" flag,
 * which can be cleared, may end up as an opt-out of this person.
 */
async function keepOptOut(
  tx: SuppressionWriter,
  workspaceId: string,
  contactId: string,
  identifiers: readonly SuppressionIdentifier[],
  actorUserId: string,
): Promise<void> {
  await suppressIdentifiers(
    tx,
    workspaceId,
    contactId,
    identifiers,
    { source: "manual", actor: { kind: "user", userId: actorUserId } },
    keyring(),
  );
}

/**
 * Saves the contact form. Someone who opted out themselves stays opted out
 * whatever the edit changes: the identifiers from before and after it are all
 * suppressed (CLAUDE.md §2.4). Emails to them that have not left yet get the
 * address of today; one that was approved needs a new approval.
 */
export async function updateContact(
  workspaceId: string,
  contactId: string,
  input: ContactRecord,
  actorUserId: string,
): Promise<ContactSaveResult> {
  try {
    return await db().transaction(async (tx) => {
      const waiting = await lockWaitingEmails(tx, workspaceId, [contactId]);
      const [before] = await tx
        .select(identifierColumns)
        .from(contact)
        .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)))
        .for("update");
      if (!before) return { ok: false, error: "not_found" } as const;
      const optedOut = await hasOwnOptOut(
        tx,
        workspaceId,
        contactId,
        contactSuppressionIdentifiers(before),
      );
      const [row] = await tx
        .update(contact)
        .set({
          ...columnsFrom(input),
          // The bounce warning is about the old address: a new one starts clean.
          emailBouncedAt: sql`case when ${contact.emailNormalized} is not distinct from ${input.emailNormalized} then ${contact.emailBouncedAt} end`,
          updatedAt: new Date(),
        })
        // Sample rows are read-only: a real person typed over one would go with the sample data.
        .where(
          and(
            eq(contact.workspaceId, workspaceId),
            eq(contact.id, contactId),
            eq(contact.isSample, false),
          ),
        )
        .returning({ id: contact.id });
      if (!row) return { ok: false, error: "not_found" } as const;
      if (optedOut) {
        await keepOptOut(
          tx,
          workspaceId,
          row.id,
          uniqueIdentifiers([
            ...contactSuppressionIdentifiers(before),
            ...contactSuppressionIdentifiers(input),
          ]),
          actorUserId,
        );
      }
      // What SoundCloud said about the old profile is not about this person any more.
      if (before.soundcloudUrlNormalized !== input.soundcloudUrlNormalized) {
        await tx
          .delete(soundcloudSignal)
          .where(
            and(
              eq(soundcloudSignal.workspaceId, workspaceId),
              eq(soundcloudSignal.contactId, row.id),
            ),
          );
      }
      const heldEmails = await moveWaitingEmails(tx, workspaceId, waiting, input.email, {
        actor: "user",
        actorUserId,
      });
      return { ok: true, id: row.id, heldEmails } as const;
    });
  } catch (error) {
    const field = duplicateFieldOf(error);
    if (field) return { ok: false, error: "duplicate", field };
    throw error;
  }
}

export async function setContactArchived(
  workspaceId: string,
  contactId: string,
  archived: boolean,
): Promise<boolean> {
  const rows = await db()
    .update(contact)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)))
    .returning({ id: contact.id });
  return rows.length > 0;
}

/**
 * Every address this contact's messages arrived at, or may have, also one they
 * no longer have. What an erasure keeps codes of; for an opt-out from the
 * catalog page, which any of those messages may have led to.
 */
export async function addressesReached(
  tx: Executor,
  workspaceId: string,
  contactId: string,
): Promise<SuppressionIdentifier[]> {
  const [profiles] = await tx
    .select({
      soundcloudUrl: contact.soundcloudUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
    })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)));
  const recipients = await tx
    .select({ id: campaignRecipient.id })
    .from(campaignRecipient)
    .where(recipientsOf(workspaceId, contactId));
  if (!profiles || recipients.length === 0) return [];
  const ids = recipients.map((row) => row.id);
  return (await arrivedAddresses(tx, workspaceId, ids, profiles)).map((row) => row.identifier);
}

/** The contact's campaign entries, with those a merge left behind for them. */
function recipientsOf(workspaceId: string, contactId: string) {
  return and(
    eq(campaignRecipient.workspaceId, workspaceId),
    or(
      eq(campaignRecipient.contactId, contactId),
      eq(campaignRecipient.mergedContactId, contactId),
    ),
  );
}

/**
 * Locks what an erasure changes in the order sending does: the messages, then
 * the contact; the recipients come last. Everything else that holds a message
 * and goes on to its recipient or contact (sendings, copies, removing a
 * recipient, bounces, replies) then either finishes first or waits, and never
 * deadlocks. A recipient's first message comes before its follow-up, as in
 * replies and bounces.
 *
 * "changed" when messages turned up while this waited for the contact, as a
 * merge can bring some: they are not locked, and locking them now would break
 * the order. With the contact locked no more can.
 */
async function lockForErasure(tx: Executor, workspaceId: string, contactId: string) {
  const theirMessages = () =>
    tx
      .select({ id: message.id })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .where(recipientsOf(workspaceId, contactId))
      .orderBy(asc(message.kind), asc(message.id));
  const locked = new Set(
    (await theirMessages().for("update", { of: message })).map((row) => row.id),
  );
  const [target] = await tx
    .select({ ...identifierColumns, soundcloudUrl: contact.soundcloudUrl })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)))
    .for("update");
  if (!target) return "not_found";
  return (await theirMessages()).every((row) => locked.has(row.id)) ? target : "changed";
}

/** Where these recipients' messages arrived, or may have, with a link they can opt out with. */
async function arrivedAddresses(
  tx: Executor,
  workspaceId: string,
  recipientIds: readonly string[],
  profiles: Parameters<typeof contactAddressOn>[1],
): Promise<DeliveredAddress[]> {
  const rows = await tx
    .select({
      listenLinkId: listenLink.id,
      toAddress: message.toAddress,
      openedAddresses: message.openedAddresses,
      ...deliveryFacts(tx),
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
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
      listenLink,
      and(
        eq(listenLink.workspaceId, message.workspaceId),
        eq(listenLink.campaignRecipientId, message.campaignRecipientId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        inArray(message.campaignRecipientId, [...recipientIds]),
        isNotNull(listenLink.tokenIssuedAt),
        eq(campaign.isSample, false),
      ),
    );
  return rows.flatMap(({ listenLinkId, toAddress, openedAddresses, ...facts }) => {
    if (!mayHaveArrived(facts)) return [];
    // Copied and never marked as sent: "Open profile" went on to follow the
    // contact, and the artist may have used it after the last copy.
    const latest =
      isAssistedChannel(facts.channel) && facts.state !== "sent"
        ? openedAddress(facts.channel, {
            current: contactAddressOn(facts.channel, profiles),
            written: toAddress,
          })
        : null;
    return deliveredIdentifiers(facts.channel, {
      toAddress,
      openedAddresses: latest === null ? openedAddresses : [...(openedAddresses ?? []), latest],
    }).map((identifier) => ({ listenLinkId, identifier }));
  });
}

/**
 * Erases a contact and their personal data (ADR-0003 §7), in one transaction:
 * campaign recipients are unlinked and lose their name snapshot, messages lose
 * their address, subject and body, replies lose their snippet, feedback loses
 * its comment, credit and own answers, and listening sessions (with their events), the
 * catalog link (with all it recorded) and support log entries are deleted.
 * Anonymous counts and message states stay, so campaign totals do not change.
 * Opt-outs in `suppression` are kept on purpose: keeping the
 * objection is what lets LinkTrack keep honouring it. For someone who opted
 * out themselves, that includes identifiers added since. Nothing is added
 * about anyone else, also not when they shared an inbox or account with
 * someone who opted out. Someone who did not opt out but has a message can
 * still do so: only one-way codes of the addresses it went to, and of their
 * catalog links' tokens, are kept for that (`services/erased-addresses.ts`).
 * The audit entries hold no contact data.
 */
export async function eraseContact(
  workspaceId: string,
  contactId: string,
  actorUserId: string,
): Promise<boolean> {
  for (;;) {
    const result = await tryEraseContact(workspaceId, contactId, actorUserId);
    if (result !== "changed") return result === "erased";
  }
}

async function tryEraseContact(
  workspaceId: string,
  contactId: string,
  actorUserId: string,
): Promise<"erased" | "not_found" | "changed"> {
  return db().transaction(async (tx) => {
    const target = await lockForErasure(tx, workspaceId, contactId);
    // Nothing is written yet: this only lets the locks go.
    if (target === "not_found" || target === "changed") return target;
    const identifiers = contactSuppressionIdentifiers(target);
    if (await hasOwnOptOut(tx, workspaceId, contactId, identifiers)) {
      await keepOptOut(tx, workspaceId, contactId, identifiers, actorUserId);
    }

    const recipientIds = (
      await tx
        .select({ id: campaignRecipient.id })
        .from(campaignRecipient)
        .where(recipientsOf(workspaceId, contactId))
    ).map((row) => row.id);

    if (recipientIds.length > 0) {
      await keepOptOutOnEntries(tx, workspaceId, contactId, recipientIds);
      // Before the addresses are cleared and the catalog link is deleted below.
      const arrived = await arrivedAddresses(tx, workspaceId, recipientIds, target);
      const catalogTokenHashes = await lockCatalogTokens(tx, workspaceId, contactId);
      await keepOptOutAfterErasure(tx, workspaceId, [
        ...addressesByLink(arrived, identifiers),
        ...addressesForCatalog(arrived, catalogTokenHashes),
      ]);
      await tx
        .update(campaignRecipient)
        .set({
          contactId: null,
          mergedContactId: null,
          displayNameSnapshot: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignRecipient.workspaceId, workspaceId),
            inArray(campaignRecipient.id, recipientIds),
          ),
        );

      const messageIds = (
        await tx
          .update(message)
          .set({
            toAddress: null,
            openedAddresses: null,
            subject: null,
            body: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(message.workspaceId, workspaceId),
              inArray(message.campaignRecipientId, recipientIds),
            ),
          )
          .returning({ id: message.id })
      ).map((row) => row.id);
      if (messageIds.length > 0) {
        await tx
          .update(reply)
          .set({ snippet: null })
          .where(and(eq(reply.workspaceId, workspaceId), inArray(reply.messageId, messageIds)));
      }

      const linkIds = (
        await tx
          .select({ id: listenLink.id })
          .from(listenLink)
          .where(
            and(
              eq(listenLink.workspaceId, workspaceId),
              inArray(listenLink.campaignRecipientId, recipientIds),
            ),
          )
          // Waits for an answer that is being saved right now, so it is erased too.
          // Not "update": an open of the link has it and then needs the messages.
          .for("key share")
      ).map((row) => row.id);
      if (linkIds.length > 0) {
        await tx
          .update(feedback)
          .set({
            preferredVersion: null,
            comment: null,
            commentQuestion: null,
            creditName: null,
            publicCredit: false,
            publicQuote: false,
            updatedAt: new Date(),
          })
          .where(
            and(eq(feedback.workspaceId, workspaceId), inArray(feedback.listenLinkId, linkIds)),
          );
        const feedbackIds = tx
          .select({ id: feedback.id })
          .from(feedback)
          .where(
            and(eq(feedback.workspaceId, workspaceId), inArray(feedback.listenLinkId, linkIds)),
          );
        await tx
          .delete(feedbackAnswer)
          .where(
            and(
              eq(feedbackAnswer.workspaceId, workspaceId),
              inArray(feedbackAnswer.feedbackId, feedbackIds),
            ),
          );
        // The anonymous link stays, so its marks would still trace a leaked
        // copy back to this person's download.
        await tx
          .delete(downloadMark)
          .where(
            and(
              eq(downloadMark.workspaceId, workspaceId),
              inArray(downloadMark.listenLinkId, linkIds),
            ),
          );
        // Listening events go with their sessions (ON DELETE CASCADE).
        await tx
          .delete(listenSession)
          .where(
            and(
              eq(listenSession.workspaceId, workspaceId),
              inArray(listenSession.listenLinkId, linkIds),
            ),
          );
      }
    }

    await tx
      .delete(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "contact.erased",
      entity: "contact",
      entityId: contactId,
      meta: { campaignRecipients: recipientIds.length },
    });
    return "erased";
  });
}

/**
 * De-duplication keys of every contact in the workspace, archived ones
 * included: the unique keys cover them too.
 */
export async function existingContactKeys(workspaceId: string): Promise<ExistingContactKeys> {
  const rows = await db()
    .select({
      email: contact.emailNormalized,
      soundcloudUrl: contact.soundcloudUrlNormalized,
    })
    .from(contact)
    .where(eq(contact.workspaceId, workspaceId));
  const keys = { email: new Set<string>(), soundcloudUrl: new Set<string>() };
  for (const row of rows) {
    if (row.email !== null) keys.email.add(row.email);
    if (row.soundcloudUrl !== null) keys.soundcloudUrl.add(row.soundcloudUrl);
  }
  return keys;
}

// 18 columns a row keeps one batch far below Postgres's 65,535 parameters.
const INSERT_BATCH_SIZE = 500;

/**
 * Inserts contacts from an import in one transaction and returns how many
 * were added. A row whose email or SoundCloud profile arrived in the meantime
 * is skipped, never merged into the existing contact.
 */
export async function insertContacts(
  workspaceId: string,
  contacts: readonly ContactInput[],
): Promise<number> {
  if (contacts.length === 0) return 0;
  return db().transaction(async (tx) => {
    let inserted = 0;
    for (let start = 0; start < contacts.length; start += INSERT_BATCH_SIZE) {
      const batch = contacts.slice(start, start + INSERT_BATCH_SIZE);
      const rows = await tx
        .insert(contact)
        .values(batch.map((input) => ({ workspaceId, ...columnsFrom(input) })))
        .onConflictDoNothing()
        .returning({ id: contact.id });
      inserted += rows.length;
    }
    return inserted;
  });
}
