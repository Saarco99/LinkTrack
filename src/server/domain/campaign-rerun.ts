import { z } from "zod";
import { campaignLimits, type RecipientChannel } from "./campaigns";
import type { MessageState } from "./message-state";

/*
 * "Use again" (first "Run again") makes a new draft campaign from another one:
 * the same message, link settings and, if the artist wants, the same
 * recipients on the same channels. The track may be changed. Nothing in it is
 * approved: every message waits for the artist again (CLAUDE.md §2.1).
 * Listening links are new; tokens are never copied.
 */

/** Who the copy goes to: the original's people again, or people picked anew. */
export const COPY_RECIPIENTS = ["same", "new"] as const;
export type CopyRecipients = (typeof COPY_RECIPIENTS)[number];

/** Why a recipient of the original campaign is left out of the copy. */
export const RERUN_SKIP_REASONS = [
  "opted_out",
  "do_not_contact",
  /** The contact was erased or archived since. */
  "removed",
  /** The contact no longer has an address on that channel. */
  "no_address",
  /** An email to the contact's address came back: it does not exist. */
  "email_bounced",
] as const;
export type RerunSkipReason = (typeof RERUN_SKIP_REASONS)[number];

export type RerunSkipCounts = Record<RerunSkipReason, number>;

/** One recipient of the original campaign, with the contact as it is now. */
export interface RerunSourceRecipient {
  recipientId: string;
  /** Null once the contact was erased. */
  contactId: string | null;
  channel: RecipientChannel;
  /** The state of the original first message (not a follow-up). */
  state: MessageState;
  contact: {
    archived: boolean;
    doNotContact: boolean;
    optedOut: boolean;
    /** The contact's current address on this recipient's channel. */
    address: string | null;
    /** Email only: an earlier email showed this address does not exist. */
    addressBounced?: boolean;
  } | null;
}

export interface RerunCarried {
  recipientId: string;
  contactId: string;
  channel: RecipientChannel;
  address: string;
}

export interface RerunPlan {
  carried: RerunCarried[];
  /** Contacts in the copy; one person can be in it on several channels. */
  people: number;
  /** Contacts left out, each counted once per reason. */
  skipped: RerunSkipCounts;
  /** Contacts in the copy whose first message of the original was sent or on its way. */
  alreadyReceived: number;
}

/** States in which the original message reached, or will reach, the recipient. */
const RECEIVED_STATES: ReadonlySet<MessageState> = new Set([
  "approved",
  "queued",
  "sending",
  "sent",
  "awaiting_manual",
]);

export function emptySkipCounts(): RerunSkipCounts {
  return { opted_out: 0, do_not_contact: 0, removed: 0, no_address: 0, email_bounced: 0 };
}

function skipReason(recipient: RerunSourceRecipient): RerunSkipReason | null {
  const { contact } = recipient;
  if (recipient.contactId === null || contact === null || contact.archived) return "removed";
  // Opt-outs come first: they apply on every channel, and say the most.
  if (contact.optedOut) return "opted_out";
  if (contact.doNotContact) return "do_not_contact";
  if (!contact.address) return "no_address";
  if (recipient.channel === "email" && contact.addressBounced) return "email_bounced";
  return null;
}

/** Which recipients go into the copy, and why the others do not. */
export function planCampaignRerun(recipients: readonly RerunSourceRecipient[]): RerunPlan {
  const carried: RerunCarried[] = [];
  const skipped = emptySkipCounts();
  const seen = new Set<string>();
  const people = new Set<string>();
  const leftOut = new Set<string>();
  const received = new Set<string>();
  for (const recipient of recipients) {
    const reason = skipReason(recipient);
    if (reason !== null) {
      const person = `${recipient.contactId ?? recipient.recipientId}:${reason}`;
      if (!leftOut.has(person)) skipped[reason] += 1;
      leftOut.add(person);
      continue;
    }
    // Checked by skipReason; repeated for the type checker.
    if (recipient.contactId === null || !recipient.contact?.address) continue;
    const key = `${recipient.contactId}:${recipient.channel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    people.add(recipient.contactId);
    carried.push({
      recipientId: recipient.recipientId,
      contactId: recipient.contactId,
      channel: recipient.channel,
      address: recipient.contact.address,
    });
    if (RECEIVED_STATES.has(recipient.state)) received.add(recipient.contactId);
  }
  return { carried, people: people.size, skipped, alreadyReceived: received.size };
}

/**
 * The copy's name, such as "Night Drive promo (copy)", cut to the name limit.
 * The wording comes translated; the original name is shortened, never the
 * wording, so the copy is always told apart.
 */
export function rerunCampaignName(original: string, format: (name: string) => string): string {
  const max = campaignLimits.name;
  const full = format(original);
  if (full.length <= max) return full;
  const room = Math.max(0, max - (full.length - original.length) - 1);
  return format(`${original.slice(0, room).trimEnd()}…`).slice(0, max);
}

/** What the copy's review page tells the artist, carried in its URL. */
export interface RerunNotice {
  copied: number;
  skipped: RerunSkipCounts;
}

const SKIP_PARAMS: Record<RerunSkipReason, string> = {
  opted_out: "optedOut",
  do_not_contact: "doNotContact",
  removed: "removed",
  no_address: "noAddress",
  email_bounced: "emailBounced",
};

export function rerunNoticeParams(notice: RerunNotice): string {
  const params = new URLSearchParams({ again: String(notice.copied) });
  for (const reason of RERUN_SKIP_REASONS) {
    if (notice.skipped[reason] > 0) params.set(SKIP_PARAMS[reason], String(notice.skipped[reason]));
  }
  return params.toString();
}

const countParam = z.coerce.number().int().min(0).max(100_000);

/** Reads the notice back from search params; null when there is none or it was tampered with. */
export function parseRerunNotice(
  params: Record<string, string | string[] | undefined>,
): RerunNotice | null {
  const read = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const copied = countParam.safeParse(read("again"));
  if (read("again") === undefined || !copied.success) return null;
  const skipped = emptySkipCounts();
  for (const reason of RERUN_SKIP_REASONS) {
    const value = read(SKIP_PARAMS[reason]);
    if (value === undefined) continue;
    const parsed = countParam.safeParse(value);
    if (!parsed.success) return null;
    skipped[reason] = parsed.data;
  }
  return { copied: copied.data, skipped };
}
