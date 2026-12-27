/*
 * Possible duplicate contacts, for the artist to review. The database already
 * refuses two contacts with the same normalized email or SoundCloud profile,
 * so this looks for the near misses those keys leave open: an address
 * written with Gmail dots or a +tag, the same name with different casing or
 * accents, the same handle on SoundCloud and Instagram, and the same WhatsApp
 * number.
 *
 * These are suggestions only. They are never used to merge on their own or
 * to match opt-outs: `dj.nova@` and `djnova@` can be two people on most
 * providers (see normalizeEmail).
 */

import { whatsAppMatchKey } from "./normalize";

export interface DuplicateCandidate {
  id: string;
  name: string;
  alias: string | null;
  emailNormalized: string | null;
  soundcloudUrlNormalized: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
}

/**
 * What to show beside each name when the artist picks which one to keep: the
 * first fact of each side that the other does not share. The two lists hold
 * the same facts in the same order; null when a side has nothing of its own.
 */
export function tellApart(
  a: readonly (string | null)[],
  b: readonly (string | null)[],
): [string | null, string | null] {
  const own = (mine: readonly (string | null)[], other: readonly (string | null)[]) =>
    mine.find((fact, index) => fact && fact !== other[index]) ?? null;
  return [own(a, b), own(b, a)];
}

export type DuplicateReason = "email" | "name" | "handle" | "phone";

export interface DuplicatePair {
  /** The two contact ids, `a` < `b`, so a pair has one spelling. */
  a: string;
  b: string;
  reasons: DuplicateReason[];
}

export const duplicateRules = {
  /** Keys shorter than this ("DJ", "Al") match too many unrelated people. */
  minKeyLength: 3,
  /** A key shared by more contacts than this is a common word, not a person. */
  maxGroupSize: 6,
  /** The page shows this many pairs at most; merging some reveals the rest. */
  maxPairs: 100,
} as const;

const GMAIL_DOMAINS: ReadonlySet<string> = new Set(["gmail.com", "googlemail.com"]);

/**
 * The address with its +tag removed, and for Gmail its dots too, because
 * Gmail delivers all of those spellings to one inbox.
 */
export function emailMatchKey(normalizedEmail: string): string {
  const at = normalizedEmail.lastIndexOf("@");
  if (at < 1) return normalizedEmail;
  let local = normalizedEmail.slice(0, at);
  let domain = normalizedEmail.slice(at + 1);
  local = local.split("+")[0] ?? local;
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** Letters and digits only, without accents, a leading "DJ" or "The". */
export function nameMatchKey(name: string): string | null {
  const key = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/^(?:dj|the)[\s._-]+/u, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  return key.length >= duplicateRules.minKeyLength ? key : null;
}

/** A SoundCloud permalink or Instagram handle without the separators people vary. */
export function handleMatchKey(handle: string): string | null {
  const key = handle.toLowerCase().replace(/[._-]/g, "");
  return key.length >= duplicateRules.minKeyLength ? key : null;
}

function soundCloudPermalink(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1);
}

export function pairKey(first: string, second: string): string {
  return first < second ? `${first}:${second}` : `${second}:${first}`;
}

const REASON_ORDER: Record<DuplicateReason, number> = {
  email: 0,
  phone: 1,
  handle: 2,
  name: 3,
};

/**
 * Pairs of contacts that may be one person, strongest first. Pairs the
 * artist marked as different people (`dismissed`, as `pairKey`s) are left out.
 */
export function findDuplicatePairs(
  contacts: readonly DuplicateCandidate[],
  dismissed: ReadonlySet<string> = new Set(),
): DuplicatePair[] {
  const groups = new Map<string, Set<string>>();
  const add = (reason: DuplicateReason, key: string | null, id: string) => {
    if (key === null) return;
    const groupKey = `${reason}\u001f${key}`;
    const group = groups.get(groupKey) ?? new Set<string>();
    group.add(id);
    groups.set(groupKey, group);
  };
  for (const contact of contacts) {
    if (contact.emailNormalized) add("email", emailMatchKey(contact.emailNormalized), contact.id);
    add("name", nameMatchKey(contact.name), contact.id);
    if (contact.alias) add("name", nameMatchKey(contact.alias), contact.id);
    if (contact.soundcloudUrlNormalized) {
      add(
        "handle",
        handleMatchKey(soundCloudPermalink(contact.soundcloudUrlNormalized)),
        contact.id,
      );
    }
    if (contact.instagramHandle) add("handle", handleMatchKey(contact.instagramHandle), contact.id);
    if (contact.whatsappNumber) add("phone", whatsAppMatchKey(contact.whatsappNumber), contact.id);
  }

  const pairs = new Map<string, DuplicatePair>();
  for (const [groupKey, members] of groups) {
    if (members.size < 2 || members.size > duplicateRules.maxGroupSize) continue;
    const reason = groupKey.slice(0, groupKey.indexOf("\u001f")) as DuplicateReason;
    const ids = [...members].sort();
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = ids[i] as string;
        const b = ids[j] as string;
        const key = pairKey(a, b);
        if (dismissed.has(key)) continue;
        const pair = pairs.get(key) ?? { a, b, reasons: [] };
        if (!pair.reasons.includes(reason)) pair.reasons.push(reason);
        pairs.set(key, pair);
      }
    }
  }

  return [...pairs.values()]
    .map((pair) => ({
      ...pair,
      reasons: pair.reasons.sort((x, y) => REASON_ORDER[x] - REASON_ORDER[y]),
    }))
    .sort(
      (x, y) =>
        y.reasons.length - x.reasons.length ||
        REASON_ORDER[x.reasons[0] as DuplicateReason] -
          REASON_ORDER[y.reasons[0] as DuplicateReason] ||
        pairKey(x.a, x.b).localeCompare(pairKey(y.a, y.b)),
    )
    .slice(0, duplicateRules.maxPairs);
}
