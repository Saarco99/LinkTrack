import "server-only";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { blindIndex, blindIndexCandidates } from "@/server/crypto/blind-index";
import { encrypt } from "@/server/crypto/encryption";
import { keyring, type Keyring } from "@/server/crypto/keyring";
import { db, type Database } from "@/server/db/client";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import {
  auditLog,
  campaign,
  campaignRecipient,
  contact,
  message,
  suppression,
  type suppressionSource,
  type SuppressionChannel,
} from "@/server/db/schema";
import {
  contactSuppressionIdentifiers,
  deliveredIdentifier,
  deliveredIdentifiers,
  identifierKey,
  isUniqueToContact,
  suppressionIndexInput,
  uniqueIdentifiers,
  type SuppressionIdentifier,
} from "@/server/domain/suppression";
import type { Executor } from "@/server/repositories/messages";
import {
  dropErasedAddresses,
  erasedAddressCoder,
  keepErasedAddresses,
  suppressErasedAddresses,
  type KeptAddress,
} from "./erased-addresses";

/*
 * Opt-outs (ADR-0003 §6). A suppression row holds one identifier, encrypted,
 * plus its blind index, and outlives the contact. An opt-out made after the
 * contact was erased has only a one-way code (erased-addresses.ts). Matching
 * is by identifier, not by contact id, so a contact erased and later imported
 * again is still suppressed. A contact counts as opted out when any of its
 * identifiers is suppressed, which also covers identifiers added after the
 * opt-out.
 */

export type SuppressionSource = (typeof suppressionSource.enumValues)[number];

/** Why a contact must not be messaged. The UI names the reason. */
export type NotContactableReason = "opted_out" | "do_not_contact";

/**
 * The contact may be messaged, but the address written on the message may
 * not: it belongs to someone who opted out or is marked do not contact. Also
 * saved as the message's `error_code`, so the artist can see why it stopped.
 */
export type AddressBlock = `address_${NotContactableReason}`;

export type OptOutActor = { kind: "user"; userId: string } | { kind: "recipient" };

export type RecordOptOutResult =
  { ok: true; added: number } | { ok: false; error: "not_found" | "no_identifiers" };

export type RecordRecipientOptOutResult =
  RecordOptOutResult | { ok: false; error: "contact_erased" };

export type RecipientContactability =
  | { contactable: true }
  | {
      contactable: false;
      reason: NotContactableReason | "contact_erased" | "contact_merged" | "not_found";
      /** Set when only the address is the problem, not the contact. */
      addressBlock?: AddressBlock;
    };

/** `db()` or a Drizzle transaction, so a caller can check inside its own transaction. */
export type SuppressionReader = Pick<Database, "select">;
export type SuppressionWriter = Pick<Database, "select" | "insert" | "update" | "delete">;
type Writer = SuppressionWriter;

export interface SuppressionOptions {
  /** Tests pass a ring with a previous key; the app uses ENCRYPTION_KEY(_PREVIOUS). */
  ring?: Keyring;
}

export interface LookupOptions extends SuppressionOptions {
  tx?: SuppressionReader;
}

// Each contact gives up to five identifiers, each matched under every key in
// the ring: 500 contacts stay far below Postgres's 65,535 parameters.
const LOOKUP_BATCH_SIZE = 500;

const identifierColumns = {
  emailNormalized: contact.emailNormalized,
  soundcloudUrlNormalized: contact.soundcloudUrlNormalized,
  trackstackInboxUrl: contact.trackstackInboxUrl,
  instagramHandle: contact.instagramHandle,
  whatsappNumber: contact.whatsappNumber,
};

interface IndexedIdentifier extends SuppressionIdentifier {
  candidates: string[];
}

/**
 * Every form an identifier can have on the list: its blind index under every
 * key, so rows not yet rotated still match, and its code from an opt-out made
 * after the contact was erased.
 */
async function identifierIndexer(
  reader: SuppressionReader,
  workspaceId: string,
  ring: Keyring,
): Promise<(identifier: SuppressionIdentifier) => IndexedIdentifier> {
  const erasedCode = await erasedAddressCoder(reader, workspaceId, ring);
  return (identifier) => ({
    ...identifier,
    candidates: [
      ...blindIndexCandidates(
        "suppression",
        suppressionIndexInput({ workspaceId, ...identifier }),
        ring,
      ),
      ...(erasedCode ? [erasedCode(identifier)] : []),
    ],
  });
}

/**
 * The stored rows among the candidates. An index covers the workspace and
 * channel, so a match always belongs to the identifier it was computed for.
 */
async function matchingRows(
  reader: SuppressionReader,
  workspaceId: string,
  identifiers: readonly IndexedIdentifier[],
): Promise<{ hmac: string; createdAt: Date }[]> {
  const byChannel = new Map<SuppressionChannel, string[]>();
  for (const identifier of identifiers) {
    byChannel.set(identifier.channel, [
      ...(byChannel.get(identifier.channel) ?? []),
      ...identifier.candidates,
    ]);
  }
  if (byChannel.size === 0) return [];
  return reader
    .select({ hmac: suppression.valueHmac, createdAt: suppression.createdAt })
    .from(suppression)
    .where(
      and(
        eq(suppression.workspaceId, workspaceId),
        or(
          ...[...byChannel].map(([channel, hmacs]) =>
            and(eq(suppression.channel, channel), inArray(suppression.valueHmac, hmacs)),
          ),
        ),
      ),
    );
}

async function matchingIndexes(
  reader: SuppressionReader,
  workspaceId: string,
  identifiers: readonly IndexedIdentifier[],
): Promise<Set<string>> {
  return new Set((await matchingRows(reader, workspaceId, identifiers)).map((row) => row.hmac));
}

interface Subject {
  key: string;
  doNotContact: boolean;
  identifiers: SuppressionIdentifier[];
}

/** Reasons for the subjects that must not be messaged; the others are left out. */
async function notContactableReasons(
  reader: SuppressionReader,
  workspaceId: string,
  subjects: readonly Subject[],
  ring: Keyring,
): Promise<Map<string, NotContactableReason>> {
  const index = await identifierIndexer(reader, workspaceId, ring);
  const indexed = subjects.map((subject) => ({
    subject,
    identifiers: subject.identifiers.map(index),
  }));
  const matched = await matchingIndexes(
    reader,
    workspaceId,
    indexed.flatMap((entry) => entry.identifiers),
  );
  const reasons = new Map<string, NotContactableReason>();
  for (const { subject, identifiers } of indexed) {
    // The recipient's own objection comes first: the artist can clear their
    // flag, but not an opt-out.
    if (identifiers.some((identifier) => identifier.candidates.some((c) => matched.has(c)))) {
      reasons.set(subject.key, "opted_out");
    } else if (subject.doNotContact) {
      reasons.set(subject.key, "do_not_contact");
    }
  }
  return reasons;
}

type RecipientTarget =
  /** `merged`: the contact is now part of another one in the same campaign. */
  | { contactId: null; merged: boolean }
  | {
      contactId: string;
      doNotContact: boolean;
      /** The contact's own, as they are now. */
      identifiers: SuppressionIdentifier[];
      /** The addresses written on the recipient's messages. */
      written: SuppressionIdentifier[];
    };

/**
 * A campaign recipient's identifiers: the contact's, plus every address its
 * messages were or will be delivered to on the recipient's channel.
 */
async function recipientTarget(
  reader: SuppressionReader,
  workspaceId: string,
  campaignRecipientId: string,
): Promise<RecipientTarget | null> {
  const [row] = await reader
    .select({
      channel: campaignRecipient.channel,
      contactId: contact.id,
      mergedContactId: campaignRecipient.mergedContactId,
      doNotContact: contact.doNotContact,
      contactIsSample: contact.isSample,
      campaignIsSample: campaign.isSample,
      ...identifierColumns,
    })
    .from(campaignRecipient)
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.id, campaignRecipientId),
      ),
    );
  if (!row) return null;
  // Erased, or left behind by a merge: nothing may be sent through it.
  if (row.contactId === null) {
    return { contactId: null, merged: row.mergedContactId !== null };
  }
  return {
    contactId: row.contactId,
    // Sample data is fictional: nothing ever goes to it, on any channel.
    doNotContact:
      (row.doNotContact ?? false) || (row.contactIsSample ?? false) || row.campaignIsSample,
    identifiers: contactSuppressionIdentifiers(row),
    written: (await messageAddresses(reader, workspaceId, campaignRecipientId)).flatMap(
      ({ channel, toAddress }) => {
        const identifier = toAddress === null ? null : deliveredIdentifier(channel, toAddress);
        return identifier ? [identifier] : [];
      },
    ),
  };
}

/** The addresses of the recipient's messages; none are left after an erasure. */
async function messageAddresses(
  reader: SuppressionReader,
  workspaceId: string,
  campaignRecipientId: string,
) {
  return reader
    .select({
      channel: campaignRecipient.channel,
      toAddress: message.toAddress,
      openedAddresses: message.openedAddresses,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.campaignRecipientId, campaignRecipientId),
        or(isNotNull(message.toAddress), isNotNull(message.openedAddresses)),
      ),
    );
}

/**
 * Reasons for the addresses that must not be written to, by `identifierKey`.
 * A message goes to the address written on it, which can be another contact's
 * by now. That contact's own opt-out counts too, also one from before the
 * artist added this address to them: the address itself is then on no list.
 * Email only: assisted channels open the contact's current profile.
 */
async function blockedAddresses(
  reader: SuppressionReader,
  workspaceId: string,
  addresses: readonly SuppressionIdentifier[],
  ring: Keyring,
): Promise<Map<string, NotContactableReason>> {
  const unique = uniqueIdentifiers(addresses);
  if (unique.length === 0) return new Map();
  const emails = unique.flatMap(({ channel, value }) => (channel === "email" ? [value] : []));
  const owners =
    emails.length === 0
      ? []
      : await reader
          .select({ doNotContact: contact.doNotContact, ...identifierColumns })
          .from(contact)
          .where(
            and(eq(contact.workspaceId, workspaceId), inArray(contact.emailNormalized, emails)),
          );
  // One contact per address: `email_normalized` is unique in a workspace.
  const ownerOf = new Map(owners.map((owner) => [owner.emailNormalized, owner]));
  return notContactableReasons(
    reader,
    workspaceId,
    unique.map((address) => {
      const owner = address.channel === "email" ? ownerOf.get(address.value) : undefined;
      return {
        key: identifierKey(address),
        doNotContact: owner?.doNotContact ?? false,
        identifiers: [address, ...(owner ? contactSuppressionIdentifiers(owner) : [])],
      };
    }),
    ring,
  );
}

/**
 * Whom an opt-out is recorded for: the contact, or only the campaign entry
 * whose message they got when no contact is left to name.
 */
type OptOutSubject = { entity: "contact" | "campaign_recipient"; id: string };

/**
 * Whether an opt-out was ever recorded for this very subject, by `suppressFor`.
 * With `by`, only one that this kind of actor made: an edit, a merge or an
 * erasure by the artist records one too, also when only an address was listed.
 */
async function hasRecordedOptOut(
  reader: SuppressionReader,
  workspaceId: string,
  subject: OptOutSubject,
  by?: OptOutActor["kind"],
): Promise<boolean> {
  const rows = await reader
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.workspaceId, workspaceId),
        eq(auditLog.action, "contact.opted_out"),
        eq(auditLog.entity, subject.entity),
        eq(auditLog.entityId, subject.id),
        by && eq(auditLog.actorKind, by),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Whether the opt-out is this contact's own, so that it covers all of their
 * identifiers: it was recorded for them, or a listed identifier can only be
 * theirs. A listed Trackstack inbox, Instagram account or WhatsApp number alone blocks the
 * contact while they have it, but may be someone else's objection.
 *
 * This rule is for blocking, and is strict on purpose: a listed email can also
 * come from its former owner. What a page says about someone's choice asks
 * `findOwnOptOuts` instead.
 */
export async function hasOwnOptOut(
  reader: SuppressionReader,
  workspaceId: string,
  contactId: string,
  identifiers: readonly SuppressionIdentifier[],
  { ring = keyring() }: SuppressionOptions = {},
): Promise<boolean> {
  const matched = await matchingIndexes(
    reader,
    workspaceId,
    identifiers.filter(isUniqueToContact).map(await identifierIndexer(reader, workspaceId, ring)),
  );
  return (
    matched.size > 0 || hasRecordedOptOut(reader, workspaceId, { entity: "contact", id: contactId })
  );
}

/**
 * Adds a row for each identifier not suppressed yet, under any key, and
 * audits the change. The contact's first opt-out is audited even when it adds
 * no row, because `hasOwnOptOut` reads that entry.
 * The unique key settles two opt-outs racing each other.
 * Exported for callers that already hold a transaction, such as a merge.
 */
export async function suppressIdentifiers(
  writer: Writer,
  workspaceId: string,
  contactId: string,
  identifiers: readonly SuppressionIdentifier[],
  input: { source: SuppressionSource; actor: OptOutActor },
  ring: Keyring,
): Promise<RecordOptOutResult> {
  return suppressFor(
    writer,
    workspaceId,
    { entity: "contact", id: contactId },
    identifiers,
    input,
    ring,
  );
}

async function suppressFor(
  writer: Writer,
  workspaceId: string,
  subject: OptOutSubject,
  identifiers: readonly SuppressionIdentifier[],
  input: { source: SuppressionSource; actor: OptOutActor },
  ring: Keyring,
): Promise<RecordOptOutResult> {
  if (identifiers.length === 0) return { ok: false, error: "no_identifiers" };
  const indexed = identifiers.map(await identifierIndexer(writer, workspaceId, ring));
  const existing = await matchingIndexes(writer, workspaceId, indexed);
  const [owner] =
    subject.entity === "contact"
      ? await writer
          .select({ isSample: contact.isSample })
          .from(contact)
          .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, subject.id)))
      : [];
  // An opt-out recorded on a sample contact is sample data too, and goes with it.
  const isSample = owner?.isSample ?? false;
  if (existing.size > 0 && !isSample) {
    // A real opt-out of a value the sample data also opted out: it is real
    // now, so removing the sample data must keep it.
    await writer
      .update(suppression)
      .set({ isSample: false })
      .where(
        and(
          eq(suppression.workspaceId, workspaceId),
          eq(suppression.isSample, true),
          inArray(suppression.valueHmac, [...existing]),
        ),
      );
  }
  const missing = indexed.filter(
    (identifier) => !identifier.candidates.some((candidate) => existing.has(candidate)),
  );
  const added =
    missing.length === 0
      ? []
      : await writer
          .insert(suppression)
          .values(
            missing.map((identifier) => ({
              workspaceId,
              channel: identifier.channel,
              source: input.source,
              isSample,
              valueEncrypted: encrypt("suppression", identifier.value, ring),
              valueHmac: blindIndex(
                "suppression",
                suppressionIndexInput({ workspaceId, ...identifier }),
                ring,
              ),
            })),
          )
          .onConflictDoNothing()
          .returning({ channel: suppression.channel });
  // Sample rows go with the sample data, so a code may still be needed then.
  if (!isSample) await dropErasedAddresses(writer, workspaceId, identifiers, ring);
  // A person's own choice is recorded even when the artist's edit already
  // carried over a listed address: `findOwnOptOuts` needs their entry.
  const by = input.actor.kind === "recipient" ? "recipient" : undefined;
  if (added.length > 0 || !(await hasRecordedOptOut(writer, workspaceId, subject, by))) {
    await auditOptOut(
      writer,
      workspaceId,
      subject,
      input,
      added.map((row) => row.channel),
    );
  }
  return { ok: true, added: added.length };
}

/** Channel names and a count only: the audit log never holds contact data. */
async function auditOptOut(
  writer: Writer,
  workspaceId: string,
  // A deleted catalog link has no id left to name.
  subject: OptOutSubject | { entity: "catalog_link"; id: null },
  input: { source: SuppressionSource; actor: OptOutActor },
  added: readonly SuppressionChannel[],
): Promise<void> {
  await writer.insert(auditLog).values({
    workspaceId,
    actorKind: input.actor.kind,
    actorUserId: input.actor.kind === "user" ? input.actor.userId : null,
    action: "contact.opted_out",
    entity: subject.entity,
    entityId: subject.id,
    meta: { source: input.source, channels: [...new Set(added)], added: added.length },
  });
}

/**
 * Records the choice of someone with no address left to list, once, so that
 * their page can still tell them it was saved (`hasRecipientOptedOut`).
 */
async function auditFirstOptOut(
  writer: Writer,
  workspaceId: string,
  subject: OptOutSubject,
  input: { source: SuppressionSource; actor: OptOutActor },
): Promise<void> {
  if (await hasRecordedOptOut(writer, workspaceId, subject, "recipient")) return;
  await auditOptOut(writer, workspaceId, subject, input, []);
}

/**
 * Keeps what someone needs to opt out after their contact is erased: one-way
 * codes of the addresses their messages went to (`addressesByLink`,
 * `addressesForCatalog`), without those that are on the list already. Called
 * by the erasure, in its transaction.
 */
export async function keepOptOutAfterErasure(
  tx: SuppressionWriter,
  workspaceId: string,
  addresses: readonly KeptAddress[],
  { ring = keyring() }: SuppressionOptions = {},
): Promise<void> {
  const index = await identifierIndexer(tx, workspaceId, ring);
  const indexed = addresses.map((address) => ({ address, ...index(address.identifier) }));
  const listed = await matchingIndexes(tx, workspaceId, indexed);
  await keepErasedAddresses(
    tx,
    workspaceId,
    indexed.flatMap(({ address, candidates }) =>
      candidates.some((candidate) => listed.has(candidate)) ? [] : [address],
    ),
    ring,
  );
}

/**
 * Records an opt-out against every identifier the contact has, so an opt-out
 * by email also stops SoundCloud, Trackstack, Instagram and WhatsApp messages. Safe to repeat:
 * identifiers already suppressed are skipped, and `added` counts new rows.
 * `alsoCover` finds more addresses of theirs, once the contact is locked.
 */
export async function recordOptOut(
  workspaceId: string,
  contactId: string,
  input: { source: SuppressionSource; actor: OptOutActor },
  { ring = keyring() }: SuppressionOptions = {},
  alsoCover?: (tx: Executor) => Promise<SuppressionIdentifier[]>,
): Promise<RecordOptOutResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select(identifierColumns)
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)))
      // Takes turns with an edit, a merge or an erasure, which lock the row
      // too: either they see this opt-out, or it covers what they saved.
      .for("no key update");
    if (!row) return { ok: false, error: "not_found" };
    return suppressIdentifiers(
      tx,
      workspaceId,
      contactId,
      uniqueIdentifiers([
        ...contactSuppressionIdentifiers(row),
        ...((await alsoCover?.(tx)) ?? []),
      ]),
      input,
      ring,
    );
  });
}

/** The artist's "opted out" action on a contact page, for an opt-out received elsewhere. */
export async function markContactOptedOut(
  workspaceId: string,
  contactId: string,
  actorUserId: string,
  options: SuppressionOptions = {},
): Promise<RecordOptOutResult> {
  return recordOptOut(
    workspaceId,
    contactId,
    { source: "manual", actor: { kind: "user", userId: actorUserId } },
    options,
  );
}

/**
 * The contact behind a campaign recipient, with its row locked, for the same
 * reason as in `recordOptOut`. After a merge that is the contact it was merged
 * into. Null when the contact was erased.
 */
async function lockContactOf(tx: Writer, workspaceId: string, campaignRecipientId: string) {
  for (;;) {
    const [recipient] = await tx
      .select({
        contactId: sql<
          string | null
        >`coalesce(${campaignRecipient.contactId}, ${campaignRecipient.mergedContactId})`,
      })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.id, campaignRecipientId),
        ),
      );
    if (!recipient) return { found: false as const };
    if (recipient.contactId === null) return { found: true as const, contact: null };
    const [locked] = await tx
      .select({ id: contact.id, ...identifierColumns })
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, recipient.contactId)))
      .for("no key update");
    if (locked) return { found: true as const, contact: locked };
    // Merged or erased while this waited for the lock: the recipient now says
    // where they went, so look again.
  }
}

/**
 * An opt-out by the recipient of a campaign message, from the unsubscribe
 * link or the listening page. Covers the contact's identifiers and the
 * addresses the messages were delivered to. A message that still holds its
 * address is enough: merges from before 2026-12-24 left no contact to find.
 */
export async function recordRecipientOptOut(
  workspaceId: string,
  campaignRecipientId: string,
  source: Extract<SuppressionSource, "unsubscribe_link" | "listening_page">,
  { ring = keyring() }: SuppressionOptions = {},
): Promise<RecordRecipientOptOutResult> {
  return db().transaction(async (tx) => {
    const target = await lockContactOf(tx, workspaceId, campaignRecipientId);
    if (!target.found) return { ok: false, error: "not_found" };
    const delivered = (await messageAddresses(tx, workspaceId, campaignRecipientId)).flatMap(
      ({ channel, ...written }) => deliveredIdentifiers(channel, written),
    );
    const input = { source, actor: { kind: "recipient" } } as const;
    const subject: OptOutSubject = target.contact
      ? { entity: "contact", id: target.contact.id }
      : { entity: "campaign_recipient", id: campaignRecipientId };
    // Erasure clears the delivered addresses too, and leaves only their codes.
    if (target.contact === null && delivered.length === 0) {
      const channels = await suppressErasedAddresses(
        tx,
        workspaceId,
        { campaignRecipientId },
        source,
      );
      if (channels.length === 0) {
        await auditFirstOptOut(tx, workspaceId, subject, input);
        return { ok: false, error: "contact_erased" };
      }
      await auditOptOut(tx, workspaceId, subject, input, channels);
      return { ok: true, added: channels.length };
    }
    const identifiers = uniqueIdentifiers([
      ...(target.contact ? contactSuppressionIdentifiers(target.contact) : []),
      ...delivered,
    ]);
    if (identifiers.length === 0) await auditFirstOptOut(tx, workspaceId, subject, input);
    return suppressFor(tx, workspaceId, subject, identifiers, input, ring);
  });
}

/**
 * An opt-out from the catalog page of a contact who was erased, by the hash of
 * its token. Does nothing when no code was kept for it, or it was used before.
 */
export async function recordErasedCatalogOptOut(
  workspaceId: string,
  catalogTokenHash: string,
): Promise<void> {
  await db().transaction(async (tx) => {
    const input = { source: "listening_page", actor: { kind: "recipient" } } as const;
    const channels = await suppressErasedAddresses(
      tx,
      workspaceId,
      { catalogTokenHash },
      input.source,
    );
    if (channels.length === 0) return;
    await auditOptOut(tx, workspaceId, { entity: "catalog_link", id: null }, input, channels);
  });
}

/**
 * Which of these contacts must not be messaged, and why: for recipient
 * selection in the campaign wizard. Contacts that may be messaged, and ids
 * outside the workspace, are left out of the map.
 */
export async function findNotContactable(
  workspaceId: string,
  contactIds: readonly string[],
  { tx = db(), ring = keyring() }: LookupOptions = {},
): Promise<Map<string, NotContactableReason>> {
  const ids = [...new Set(contactIds)];
  const reasons = new Map<string, NotContactableReason>();
  for (let start = 0; start < ids.length; start += LOOKUP_BATCH_SIZE) {
    const rows = await tx
      .select({
        id: contact.id,
        doNotContact: contact.doNotContact,
        isSample: contact.isSample,
        ...identifierColumns,
      })
      .from(contact)
      .where(
        and(
          eq(contact.workspaceId, workspaceId),
          inArray(contact.id, ids.slice(start, start + LOOKUP_BATCH_SIZE)),
        ),
      );
    const batch = await notContactableReasons(
      tx,
      workspaceId,
      rows.map((row) => ({
        key: row.id,
        // A sample contact is fictional and never messaged.
        doNotContact: row.doNotContact || row.isSample,
        identifiers: contactSuppressionIdentifiers(row),
      })),
      ring,
    );
    for (const [id, reason] of batch) reasons.set(id, reason);
  }
  return reasons;
}

/** When each of these contacts, or someone merged into them, opted out themselves. */
async function recordedOptOutDates(
  reader: SuppressionReader,
  workspaceId: string,
  contactIds: readonly string[],
): Promise<{ contactId: string; at: Date }[]> {
  // Each contact stands for itself and for everyone merged into it, step by step.
  const standsFor = new Map(contactIds.map((id) => [id, id]));
  let step = [...standsFor.keys()];
  while (step.length > 0) {
    const merges = await reader
      .select({
        keptId: auditLog.entityId,
        mergedId: sql<string | null>`${auditLog.meta} ->> 'mergedContactId'`,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "contact.merged"),
          eq(auditLog.entity, "contact"),
          inArray(auditLog.entityId, step),
        ),
      );
    step = [];
    for (const { keptId, mergedId } of merges) {
      const contactId = keptId === null ? undefined : standsFor.get(keptId);
      if (!contactId || mergedId === null || standsFor.has(mergedId)) continue;
      standsFor.set(mergedId, contactId);
      step.push(mergedId);
    }
  }
  const entries = await reader
    .select({ subjectId: auditLog.entityId, at: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.workspaceId, workspaceId),
        eq(auditLog.action, "contact.opted_out"),
        eq(auditLog.actorKind, "recipient"),
        eq(auditLog.entity, "contact"),
        inArray(auditLog.entityId, [...standsFor.keys()]),
      ),
    );
  return entries.flatMap(({ subjectId, at }) => {
    const contactId = subjectId === null ? undefined : standsFor.get(subjectId);
    return contactId ? [{ contactId, at }] : [];
  });
}

/**
 * Which of these contacts opted out themselves, and when they first did; for
 * one page of contacts. Only what they did with a link of their own counts, as
 * the audit log has it. A listed address proves nothing, not even an email:
 * it can be a label's, or have moved from someone else to them. Such a contact
 * is left out here, though `findNotContactable` gives "opted_out" for them.
 */
export async function findOwnOptOuts(
  workspaceId: string,
  contactIds: readonly string[],
  { tx = db(), ring = keyring() }: LookupOptions = {},
): Promise<Map<string, Date>> {
  if (contactIds.length === 0) return new Map();
  const contacts = await tx
    .select({ id: contact.id, isSample: contact.isSample, ...identifierColumns })
    .from(contact)
    .where(and(eq(contact.workspaceId, workspaceId), inArray(contact.id, [...contactIds])));
  if (contacts.length === 0) return new Map();
  const index = await identifierIndexer(tx, workspaceId, ring);
  // The made-up opt-out of sample data has no audit entry, and its addresses
  // belong to nobody else.
  const indexed = contacts
    .filter(({ isSample }) => isSample)
    .map((row) => ({
      contactId: row.id,
      identifiers: contactSuppressionIdentifiers(row).map(index),
    }));
  const listed = new Map(
    (
      await matchingRows(
        tx,
        workspaceId,
        indexed.flatMap(({ identifiers }) => identifiers),
      )
    ).map((row) => [row.hmac, row.createdAt]),
  );
  const dates = [
    ...(await recordedOptOutDates(
      tx,
      workspaceId,
      contacts.map(({ id }) => id),
    )),
    ...indexed.flatMap(({ contactId, identifiers }) =>
      identifiers
        .flatMap(({ candidates }) => candidates.flatMap((candidate) => listed.get(candidate) ?? []))
        .map((at) => ({ contactId, at })),
    ),
  ];
  const first = new Map<string, Date>();
  for (const { contactId, at } of dates) {
    const known = first.get(contactId);
    if (known === undefined || at < known) first.set(contactId, at);
  }
  return first;
}

/**
 * When the contact first opted out themselves; null when they did not, also
 * when only an address they share is blocked (`findOwnOptOuts`).
 */
export async function contactOptedOutAt(
  workspaceId: string,
  contactId: string,
  options: LookupOptions = {},
): Promise<Date | null> {
  return (await findOwnOptOuts(workspaceId, [contactId], options)).get(contactId) ?? null;
}

/**
 * Before a contact is erased: when they opted out themselves, records it for
 * each of their campaign entries too, without contact data. Their listening
 * links stay, and must go on saying that the choice was saved.
 */
export async function keepOptOutOnEntries(
  tx: SuppressionWriter,
  workspaceId: string,
  contactId: string,
  campaignRecipientIds: readonly string[],
): Promise<void> {
  if (campaignRecipientIds.length === 0) return;
  if ((await recordedOptOutDates(tx, workspaceId, [contactId])).length === 0) return;
  await tx.insert(auditLog).values(
    campaignRecipientIds.map((entityId) => ({
      workspaceId,
      // Still the person's own choice; the artist only deletes the contact.
      actorKind: "recipient" as const,
      action: "contact.opted_out",
      entity: "campaign_recipient" satisfies OptOutSubject["entity"],
      entityId,
      meta: { carriedOver: true, channels: [], added: 0 },
    })),
  );
}

/**
 * Whether the person behind a campaign recipient opted out themselves: the
 * contact, the one they were merged into, or, when no contact is left, the
 * recipient's own link. Says nothing about anyone they share an address with,
 * so their page can show the answer.
 */
export async function hasRecipientOptedOut(
  workspaceId: string,
  campaignRecipientId: string,
  { tx = db(), ring = keyring() }: LookupOptions = {},
): Promise<boolean> {
  const [row] = await tx
    .select({
      contactId: sql<
        string | null
      >`coalesce(${campaignRecipient.contactId}, ${campaignRecipient.mergedContactId})`,
    })
    .from(campaignRecipient)
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.id, campaignRecipientId),
      ),
    );
  if (!row) return false;
  if (row.contactId !== null) {
    return (await findOwnOptOuts(workspaceId, [row.contactId], { tx, ring })).has(row.contactId);
  }
  const subject: OptOutSubject = { entity: "campaign_recipient", id: campaignRecipientId };
  return hasRecordedOptOut(tx, workspaceId, subject, "recipient");
}

/**
 * Which of these messages are written to an address that must not be written
 * to, by message id. It looks at the address only: check the contacts with
 * `findNotContactable` as well.
 */
export async function findBlockedAddresses(
  workspaceId: string,
  messages: readonly { messageId: string; channel: DeliveryChannel; toAddress: string | null }[],
  { tx = db(), ring = keyring() }: LookupOptions = {},
): Promise<Map<string, AddressBlock>> {
  const written = messages.flatMap(({ messageId, channel, toAddress }) => {
    const address = toAddress === null ? null : deliveredIdentifier(channel, toAddress);
    return address ? [{ messageId, address }] : [];
  });
  const blocks = new Map<string, AddressBlock>();
  for (let start = 0; start < written.length; start += LOOKUP_BATCH_SIZE) {
    const batch = written.slice(start, start + LOOKUP_BATCH_SIZE);
    const reasons = await blockedAddresses(
      tx,
      workspaceId,
      batch.map(({ address }) => address),
      ring,
    );
    for (const { messageId, address } of batch) {
      const reason = reasons.get(identifierKey(address));
      if (reason) blocks.set(messageId, `address_${reason}`);
    }
  }
  return blocks;
}

/**
 * Whether a campaign recipient may be messaged now: in the send job just
 * before delivery, when the artist copies an assisted message or marks it as
 * sent, and for follow-ups. Also checks the addresses written on the
 * recipient's messages, which can differ from the contact's current ones.
 * Approval and the review step check both for a whole campaign, with
 * `findNotContactable` and `findBlockedAddresses`.
 * Anything but `contactable: true` means do not send.
 */
export async function checkRecipientContactable(
  workspaceId: string,
  campaignRecipientId: string,
  { tx = db(), ring = keyring() }: LookupOptions = {},
): Promise<RecipientContactability> {
  const target = await recipientTarget(tx, workspaceId, campaignRecipientId);
  if (!target) return { contactable: false, reason: "not_found" };
  if (target.contactId === null) {
    return { contactable: false, reason: target.merged ? "contact_merged" : "contact_erased" };
  }
  const reasons = await notContactableReasons(
    tx,
    workspaceId,
    [{ key: target.contactId, doNotContact: target.doNotContact, identifiers: target.identifiers }],
    ring,
  );
  const reason = reasons.get(target.contactId);
  if (reason) return { contactable: false, reason };

  const own = new Set(target.identifiers.map(identifierKey));
  const blocked = await blockedAddresses(
    tx,
    workspaceId,
    target.written.filter((address) => !own.has(identifierKey(address))),
    ring,
  );
  const [addressReason] = blocked.values();
  return addressReason
    ? { contactable: false, reason: addressReason, addressBlock: `address_${addressReason}` }
    : { contactable: true };
}
