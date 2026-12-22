import "server-only";
import { cache } from "react";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import {
  generateListenToken,
  hashListenToken,
  isListenTokenFormat,
  listenTokenMatches,
} from "@/server/crypto/tokens";
import {
  catalogGoesInEmails,
  catalogPageOpen,
  inCatalogAudience,
  type CatalogClosedReason,
  type CatalogSettingsInput,
  type CatalogWords,
} from "@/server/domain/catalog";
import {
  CATALOG_LINK_PLACEHOLDER,
  catalogPageUrl,
  type MessageKind,
} from "@/server/domain/merge-fields";
import {
  ensureCatalogLinkRow,
  findCatalogLinkByTokenHash,
  getCatalog,
  getCatalogContactFacts,
  getContactOfListenLink,
  listCatalogLinksOf,
  saveCatalog,
  storeCatalogToken,
  updateCatalogLink,
  type CatalogLinkRow,
  type StoredCatalog,
} from "@/server/repositories/catalog";
import { hasBenefit } from "./plans";
import { findNotContactable } from "./suppression";

const log = logger.child({ component: "catalog" });

/** For tests and callers that already know the time or the plans switch. */
export interface CatalogOptions {
  /** The instance's address; the env's APP_URL when left out. */
  appUrl?: string;
  now?: Date;
  plansOn?: boolean;
}

/** The artist's line before the link, or the translated default. */
export function catalogEmailLine(words: CatalogWords): string {
  if (words.emailLine) return words.emailLine;
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "catalog" });
  return t("emailLineDefault");
}

// A track whose audio is gone stays in the list, out of sight, until it has some again.
const visibleTrackCount = (stored: StoredCatalog) =>
  stored.tracks.filter((track) => !track.isArchived && track.hasAudio).length;

export type SaveCatalogSettingsResult =
  { ok: true } | { ok: false; error: "plan_needed" | "track_unavailable" };

/** Saving is part of Pro and Max; the editor lets everybody try it first. */
export async function saveCatalogSettings(
  workspaceId: string,
  input: CatalogSettingsInput,
  options: CatalogOptions = {},
): Promise<SaveCatalogSettingsResult> {
  if (!(await hasBenefit(workspaceId, "catalog", options.now, options.plansOn))) {
    return { ok: false, error: "plan_needed" };
  }
  return saveCatalog(workspaceId, input, options.now ?? new Date());
}

interface PersonFacts {
  link: CatalogLinkRow | null;
  contactable: boolean;
  inAudience: boolean;
}

/** Everything about these people that decides their catalog, read in a few queries. */
async function factsOf(
  workspaceId: string,
  contactIds: readonly string[],
  stored: StoredCatalog,
): Promise<Map<string, PersonFacts>> {
  const [contacts, links, blocked] = await Promise.all([
    getCatalogContactFacts(workspaceId, contactIds),
    listCatalogLinksOf(workspaceId, contactIds),
    findNotContactable(workspaceId, contactIds),
  ]);
  const facts = new Map<string, PersonFacts>();
  for (const [contactId, person] of contacts) {
    facts.set(contactId, {
      link: links.get(contactId) ?? null,
      contactable: !person.isArchived && !blocked.has(contactId),
      inAudience: inCatalogAudience(person, stored),
    });
  }
  return facts;
}

function pageFacts(person: PersonFacts, planIncludes: boolean, trackCount: number, now: Date) {
  return {
    planIncludes,
    contactable: person.contactable,
    turnedOff: person.link?.turnedOffAt != null,
    endsAt: person.link?.endsAt ?? null,
    trackCount,
    now,
  };
}

export interface OpenCatalogLink {
  id: string;
  workspaceId: string;
  contactId: string;
  lastVisitAt: Date | null;
}

/**
 * Resolves a catalog token. Malformed, unknown, replaced, turned off, ended,
 * opted out, erased and plan-less all give null, and callers answer them the
 * same way (CLAUDE.md §10).
 */
export async function openCatalogLink(
  token: string,
  options: CatalogOptions = {},
): Promise<OpenCatalogLink | null> {
  if (!isListenTokenFormat(token)) return null;
  const link = await findCatalogLinkByTokenHash(hashListenToken(token));
  if (!link?.tokenHash || !listenTokenMatches(token, link.tokenHash)) return null;
  const now = options.now ?? new Date();
  // One round trip, not two: every play and seek of the catalog opens the link.
  const [stored, planIncludes, facts, blocked] = await Promise.all([
    getCatalog(link.workspaceId),
    hasBenefit(link.workspaceId, "catalog", now, options.plansOn),
    getCatalogContactFacts(link.workspaceId, [link.contactId]),
    findNotContactable(link.workspaceId, [link.contactId]),
  ]);
  const person = facts.get(link.contactId);
  if (!person) return null;
  const open = catalogPageOpen({
    planIncludes,
    contactable: !person.isArchived && !blocked.has(link.contactId),
    turnedOff: link.turnedOffAt !== null,
    endsAt: link.endsAt,
    trackCount: visibleTrackCount(stored),
    now,
  });
  if (!open.open) return null;
  return {
    id: link.id,
    workspaceId: link.workspaceId,
    contactId: link.contactId,
    lastVisitAt: link.lastVisitAt,
  };
}

/**
 * openCatalogLink once per page render: the page, its look and its words all
 * need the open link, and each opening costs several queries.
 */
export const openCatalogLinkForRender = cache((token: string): Promise<OpenCatalogLink | null> =>
  openCatalogLink(token),
);

/**
 * The contact's catalog address, made the first time it is needed. Only the
 * hash is looked up; the token is kept encrypted so every message carries the
 * same address. Never log the result.
 */
async function ensureCatalogUrl(
  workspaceId: string,
  contactId: string,
  now: Date,
  appUrl: string = env().APP_URL,
) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const link = await ensureCatalogLinkRow(workspaceId, contactId);
    if (link.tokenEncrypted) {
      try {
        return catalogPageUrl(appUrl, decrypt("catalog-token", link.tokenEncrypted));
      } catch (error) {
        log.warn("could not decrypt a catalog token", { error });
        return null;
      }
    }
    const { token, hash } = generateListenToken();
    const stored = await storeCatalogToken(workspaceId, link.id, {
      hash,
      encrypted: encrypt("catalog-token", token),
      issuedAt: now,
    });
    if (stored) return catalogPageUrl(appUrl, token);
  }
  return null;
}

/**
 * The line and address a message to this person carries, or null when the
 * catalog does not go to them now. Checked at delivery, so a plan that ended,
 * an opt-out or "turned off" since approval leaves the link out.
 */
export async function catalogLinkForDelivery(
  workspaceId: string,
  contactId: string,
  options: CatalogOptions = {},
): Promise<{ line: string; url: string } | null> {
  const lines = await catalogLinesFor(workspaceId, [contactId], options);
  const line = lines.get(contactId);
  if (line === undefined) return null;
  const url = await ensureCatalogUrl(
    workspaceId,
    contactId,
    options.now ?? new Date(),
    options.appUrl,
  );
  return url === null ? null : { line, url };
}

/**
 * The catalog a message carries: a first message, or any that names
 * {{catalog_link}}. Checked when it goes out, not at approval, so an opt-out
 * or an ended plan since then leaves it out.
 */
export async function catalogForMessage(
  workspaceId: string,
  contactId: string | null,
  message: { kind: MessageKind; body: string },
  options: CatalogOptions = {},
): Promise<{ line: string; url: string } | null> {
  if (contactId === null) return null;
  if (message.kind !== "initial" && !message.body.includes(CATALOG_LINK_PLACEHOLDER)) return null;
  return catalogLinkForDelivery(workspaceId, contactId, options);
}

/**
 * The catalog line of each contact the catalog goes to, for previews. Makes
 * no address: only delivery and the artist's "Copy link" do.
 */
export async function catalogLinesFor(
  workspaceId: string,
  contactIds: readonly string[],
  options: CatalogOptions = {},
): Promise<Map<string, string>> {
  const lines = new Map<string, string>();
  if (contactIds.length === 0) return lines;
  const now = options.now ?? new Date();
  const stored = await getCatalog(workspaceId);
  if (!stored.inEmails) return lines;
  if (!(await hasBenefit(workspaceId, "catalog", now, options.plansOn))) return lines;
  const facts = await factsOf(workspaceId, contactIds, stored);
  const line = catalogEmailLine(stored.words);
  for (const [contactId, person] of facts) {
    const goes = catalogGoesInEmails({
      ...pageFacts(person, true, visibleTrackCount(stored), now),
      inEmails: stored.inEmails,
      inAudience: person.inAudience,
    });
    if (goes) lines.set(contactId, line);
  }
  return lines;
}

/**
 * Whether a listening page shows "Hear more of my music". The same rule as
 * the line in emails, for the person the link went to; makes no address.
 */
export async function catalogOnListenPage(
  link: { id: string; workspaceId: string },
  options: CatalogOptions = {},
): Promise<boolean> {
  const contactId = await getContactOfListenLink(link.workspaceId, link.id);
  if (contactId === null) return false;
  return (await catalogLinesFor(link.workspaceId, [contactId], options)).has(contactId);
}

/** Where "Hear more of my music" leads: that person's catalog, or null. Never log it. */
export async function catalogUrlForListenLink(
  link: { id: string; workspaceId: string },
  options: CatalogOptions = {},
): Promise<string | null> {
  const contactId = await getContactOfListenLink(link.workspaceId, link.id);
  if (contactId === null) return null;
  return (await catalogLinkForDelivery(link.workspaceId, contactId, options))?.url ?? null;
}

/** "Turn off for this person": their page closes until it is turned on again. */
export async function setCatalogTurnedOff(
  workspaceId: string,
  contactId: string,
  off: boolean,
  now: Date = new Date(),
): Promise<void> {
  await ensureCatalogLinkRow(workspaceId, contactId);
  await updateCatalogLink(workspaceId, contactId, { turnedOffAt: off ? now : null });
}

export async function setCatalogEnd(
  workspaceId: string,
  contactId: string,
  endsAt: Date | null,
): Promise<void> {
  await ensureCatalogLinkRow(workspaceId, contactId);
  await updateCatalogLink(workspaceId, contactId, { endsAt });
}

/** The old address closes for good; the next message or copy makes a new one. */
export async function newCatalogLink(workspaceId: string, contactId: string): Promise<void> {
  await updateCatalogLink(workspaceId, contactId, {
    tokenHash: null,
    tokenEncrypted: null,
    tokenIssuedAt: null,
  });
}

export type CatalogStatus = {
  /** The plan includes the catalog. */
  planIncludes: boolean;
  /** Their first emails carry the link. */
  inEmails: boolean;
  /** Null: the page opens for them now. */
  closedReason: CatalogClosedReason | null;
  turnedOff: boolean;
  endsAt: Date | null;
  hasAddress: boolean;
};

/** The contact page's catalog line. Null for a contact that is not the workspace's. */
export async function catalogStatusOf(
  workspaceId: string,
  contactId: string,
  options: CatalogOptions = {},
): Promise<CatalogStatus | null> {
  const now = options.now ?? new Date();
  const [stored, planIncludes] = await Promise.all([
    getCatalog(workspaceId),
    hasBenefit(workspaceId, "catalog", now, options.plansOn),
  ]);
  const person = (await factsOf(workspaceId, [contactId], stored)).get(contactId);
  if (!person) return null;
  const facts = pageFacts(person, planIncludes, visibleTrackCount(stored), now);
  const open = catalogPageOpen(facts);
  return {
    planIncludes,
    inEmails: catalogGoesInEmails({
      ...facts,
      inEmails: stored.inEmails,
      inAudience: person.inAudience,
    }),
    closedReason: open.open ? null : open.reason,
    turnedOff: facts.turnedOff,
    endsAt: facts.endsAt,
    hasAddress: person.link?.tokenHash != null,
  };
}

export type CopyCatalogLinkResult =
  { ok: true; url: string } | { ok: false; error: "plan_needed" | "closed" | "not_found" };

/** "Copy link" on a contact page: the person's address, while their page opens. */
export async function copyCatalogLink(
  workspaceId: string,
  contactId: string,
  options: CatalogOptions = {},
): Promise<CopyCatalogLinkResult> {
  const status = await catalogStatusOf(workspaceId, contactId, options);
  if (!status) return { ok: false, error: "not_found" };
  if (!status.planIncludes) return { ok: false, error: "plan_needed" };
  if (status.closedReason !== null) return { ok: false, error: "closed" };
  const url = await ensureCatalogUrl(workspaceId, contactId, options.now ?? new Date());
  return url === null ? { ok: false, error: "closed" } : { ok: true, url };
}
