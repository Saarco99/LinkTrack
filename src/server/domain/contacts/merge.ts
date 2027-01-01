import { type ContactInput } from "./contact-input";
import { contactLimits } from "./contact-options";

/** A contact as the merge reads it: the editable columns plus what LinkTrack keeps itself. */
export interface MergeableContact extends ContactInput {
  soundcloudAvatarUrl: string | null;
  lastContactedAt: Date | null;
  /** Since when the bell is on. */
  bellSince?: Date | null;
  /** Belongs to the email address, so it moves with it. */
  emailBouncedAt?: Date | null;
}

export type MergedContact = MergeableContact;

const TIER_RANK = { A: 0, B: 1, C: 2 } as const;

/**
 * Folds `other` into `keep`. The contact the artist keeps wins every field
 * it has; its blanks are filled from the other one. Each identifier moves
 * with its normalized key (an email with its bounce flag), and the
 * SoundCloud picture with the profile it belongs to. Lists and genres are combined, notes are kept from both, and
 * the stricter choice wins where it matters: "do not contact" stays on if
 * either had it, and the higher tier is kept. Opt-outs are not columns here;
 * the merge service carries them over (see mergeContacts).
 */
export function mergeContactRecords(
  keep: MergeableContact,
  other: MergeableContact,
): MergedContact {
  const emailFrom = keep.email !== null ? keep : other;
  const soundcloudFrom = keep.soundcloudUrl !== null ? keep : other;
  return {
    name: keep.name,
    alias: keep.alias ?? other.alias,
    role: keep.role === "other" ? other.role : keep.role,
    email: emailFrom.email,
    emailNormalized: emailFrom.emailNormalized,
    emailBouncedAt: emailFrom.emailBouncedAt ?? null,
    soundcloudUrl: soundcloudFrom.soundcloudUrl,
    soundcloudUrlNormalized: soundcloudFrom.soundcloudUrlNormalized,
    soundcloudAvatarUrl: soundcloudFrom.soundcloudAvatarUrl,
    trackstackInboxUrl: keep.trackstackInboxUrl ?? other.trackstackInboxUrl,
    instagramHandle: keep.instagramHandle ?? other.instagramHandle,
    whatsappNumber: keep.whatsappNumber ?? other.whatsappNumber,
    country: keep.country ?? other.country,
    genres: combine(keep.genres, other.genres, contactLimits.genres.maxItems),
    tags: combine(keep.tags, other.tags, contactLimits.tags.maxItems),
    tier: higherTier(keep.tier, other.tier),
    preferredChannel: keep.preferredChannel ?? other.preferredChannel,
    labelDemoPolicy: keep.labelDemoPolicy ?? other.labelDemoPolicy,
    notes: combineNotes(keep.notes, other.notes),
    doNotContact: keep.doNotContact || other.doNotContact,
    bellSince: keep.bellSince ?? other.bellSince ?? null,
    lastContactedAt: later(keep.lastContactedAt, other.lastContactedAt),
  };
}

/** Both lists in order, without repeats; past the limit the kept contact's come first. */
function combine(first: readonly string[], second: readonly string[], max: number): string[] {
  return [...new Set([...first, ...second])].slice(0, max);
}

function higherTier(
  first: MergeableContact["tier"],
  second: MergeableContact["tier"],
): MergeableContact["tier"] {
  if (first === null) return second;
  if (second === null) return first;
  return TIER_RANK[first] <= TIER_RANK[second] ? first : second;
}

function combineNotes(first: string | null, second: string | null): string | null {
  if (first === null || first === second) return first ?? second;
  if (second === null) return first;
  return `${first}\n\n${second}`.slice(0, contactLimits.notes);
}

function later(first: Date | null, second: Date | null): Date | null {
  if (first === null) return second;
  if (second === null) return first;
  return first >= second ? first : second;
}
