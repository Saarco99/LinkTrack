import {
  RECIPIENT_CHANNELS,
  type ChannelStatus,
  type ReceivedWarning,
  type RecipientBlock,
  type RecipientChannel,
} from "./campaigns";
import { numberSearchDigits } from "./contacts/number-search";

/*
 * The rules of the people step: who a press picks, and what a second press
 * takes off again. They only decide what the screen offers; the server checks
 * opt-outs, addresses and channels again when the picks are added.
 */

/** What the people step knows about one contact. */
export interface PickablePerson {
  contactId: string;
  name: string;
  alias: string | null;
  email: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
  /** The contact's lists. */
  tags: readonly string[];
  genres: readonly string[];
  channels: Readonly<Record<RecipientChannel, ChannelStatus>>;
  defaultChannel: RecipientChannel | null;
  block: RecipientBlock | null;
  receivedTrack: ReceivedWarning | null;
}

/** Picked by the artist's own press on the person; anything else in `by` is a list's name. */
export const BY_HAND = "";

export interface PersonPick {
  channels: ReadonlySet<RecipientChannel>;
  /** Every way this person was picked, so a list taken off leaves the others. */
  by: ReadonlySet<string>;
}

/** Contact id to pick. Someone without a channel is not in it. */
export type Picks = ReadonlyMap<string, PersonPick>;

/** At most this many picks (a person on one channel) are added at once. */
export const MAX_PICKS = 1_500;

export interface PeopleFilters {
  q: string;
  tag: string;
  genre: string;
}
export const NO_FILTERS: PeopleFilters = { q: "", tag: "", genre: "" };

export function isFiltered(filters: PeopleFilters): boolean {
  return filters.q.trim() !== "" || filters.tag !== "" || filters.genre !== "";
}

/** The same people the server finds (see `listRecipientCandidates`). */
export function matchesFilters(person: PickablePerson, filters: PeopleFilters): boolean {
  if (filters.tag !== "" && !person.tags.includes(filters.tag.toLowerCase())) return false;
  if (filters.genre !== "" && !person.genres.includes(filters.genre.toLowerCase())) return false;
  const query = filters.q.trim().toLowerCase();
  if (query === "") return true;
  const texts = [person.name, person.alias, person.email, person.instagramHandle];
  if (texts.some((text) => text?.toLowerCase().includes(query))) return true;
  const digits = numberSearchDigits(query);
  return digits !== null && (person.whatsappNumber?.includes(digits) ?? false);
}

export function canBePicked(person: PickablePerson): boolean {
  return person.block === null && person.defaultChannel !== null;
}

export function inCampaign(person: PickablePerson): boolean {
  return RECIPIENT_CHANNELS.some((channel) => person.channels[channel] === "already_added");
}

/**
 * Whether a press for many people at once may pick this one. Someone who is in
 * the campaign already is left out: picking a list again must not write to them
 * a second time on another channel. Their own row still can.
 */
export function canBePickedWithOthers(person: PickablePerson): boolean {
  return canBePicked(person) && !inCampaign(person);
}

function changed(picks: Picks, contactId: string, pick: PersonPick | null): Picks {
  const next = new Map(picks);
  if (pick === null || pick.channels.size === 0) next.delete(contactId);
  else next.set(contactId, pick);
  return next;
}

/** The person's own row: their usual channel, or nobody any more, however they were picked. */
export function pickPerson(picks: Picks, person: PickablePerson, on: boolean): Picks {
  if (!on) return changed(picks, person.contactId, null);
  if (!canBePicked(person) || person.defaultChannel === null) return picks;
  return changed(picks, person.contactId, {
    channels: new Set([person.defaultChannel]),
    by: new Set([BY_HAND]),
  });
}

export function pickChannel(
  picks: Picks,
  person: PickablePerson,
  channel: RecipientChannel,
  on: boolean,
): Picks {
  if (on && (person.block !== null || person.channels[channel] !== "available")) return picks;
  const current = picks.get(person.contactId);
  const channels = new Set(current?.channels);
  if (on) channels.add(channel);
  else channels.delete(channel);
  return changed(picks, person.contactId, { channels, by: current?.by ?? new Set([BY_HAND]) });
}

/** Picks everyone who can be; who was picked already keeps the channels chosen for them. */
export function pickPeople(
  picks: Picks,
  people: readonly PickablePerson[],
  by: string = BY_HAND,
): Picks {
  const next = new Map(picks);
  for (const person of people) {
    if (!canBePickedWithOthers(person) || person.defaultChannel === null) continue;
    const current = next.get(person.contactId);
    next.set(person.contactId, {
      channels: current?.channels ?? new Set([person.defaultChannel]),
      by: new Set([...(current?.by ?? []), by]),
    });
  }
  return next;
}

export function dropPeople(picks: Picks, people: readonly PickablePerson[]): Picks {
  const next = new Map(picks);
  for (const person of people) next.delete(person.contactId);
  return next;
}

/** Takes a list off again. Who was also picked another way stays. */
export function dropList(picks: Picks, list: string): Picks {
  const next = new Map(picks);
  for (const [contactId, pick] of picks) {
    if (!pick.by.has(list)) continue;
    const by = new Set(pick.by);
    by.delete(list);
    if (by.size === 0) next.delete(contactId);
    else next.set(contactId, { ...pick, by });
  }
  return next;
}

export function listIsPicked(picks: Picks, list: string): boolean {
  return [...picks.values()].some((pick) => pick.by.has(list));
}

/** What picking a list did, for the line that says so. */
export interface ListResult {
  picked: number;
  /** Of those picked, who got this track or release before. */
  received: number;
  /** Who got only a track of this release. */
  receivedPart: number;
  /** Who has a message with it that has not gone out yet. */
  onItsWay: number;
  inCampaign: number;
  blocked: number;
  /** On the list, but not among the people the server sent. */
  notLoaded: number;
}

export function listResult(people: readonly PickablePerson[], onList: number): ListResult {
  const picked = people.filter(canBePickedWithOthers);
  const already = people.filter(
    (person) => inCampaign(person) && (person.block === null || person.block === "already_added"),
  ).length;
  const earlier = picked.flatMap(({ receivedTrack }) => receivedTrack ?? []);
  const sent = earlier.filter(({ sentAt }) => sentAt !== null);
  const part = sent.filter(({ what }) => what === "release_track").length;
  return {
    picked: picked.length,
    received: sent.length - part,
    receivedPart: part,
    onItsWay: earlier.length - sent.length,
    inCampaign: already,
    blocked: people.length - picked.length - already,
    notLoaded: Math.max(0, onList - people.length),
  };
}

/**
 * The picks that still make sense after the server sent the page again: what
 * was added since is done, and who cannot be picked any more is off. So is who
 * is missing when everyone was sent: deleted, archived or merged elsewhere.
 */
export function stillPicked(
  picks: Picks,
  { people, complete }: { people: readonly PickablePerson[]; complete: boolean },
  addedKeys: readonly string[],
): Picks {
  const added = new Set(addedKeys);
  const byId = new Map(people.map((person) => [person.contactId, person]));
  const next = new Map<string, PersonPick>();
  for (const [contactId, pick] of picks) {
    const person = byId.get(contactId);
    if (person ? person.block !== null : complete) continue;
    const channels = new Set(
      [...pick.channels].filter(
        (channel) =>
          !added.has(pickKey(contactId, channel)) &&
          (person === undefined || person.channels[channel] === "available"),
      ),
    );
    if (channels.size > 0) next.set(contactId, { ...pick, channels });
  }
  return next;
}

/** `<contactId>:<channel>`, as `recipientPickSchema` reads it. */
export function pickKey(contactId: string, channel: RecipientChannel): string {
  return `${contactId}:${channel}`;
}

export function pickKeys(picks: Picks): string[] {
  return [...picks].flatMap(([contactId, { channels }]) =>
    [...channels].map((channel) => pickKey(contactId, channel)),
  );
}

/** The ways this person gets the track: what is picked, or what a press would pick. */
export function waysFor(person: PickablePerson, pick: PersonPick | undefined): RecipientChannel[] {
  if (pick) return RECIPIENT_CHANNELS.filter((channel) => pick.channels.has(channel));
  return person.defaultChannel === null ? [] : [person.defaultChannel];
}

/** The channels a row offers: every one this person has an address for. */
export function channelChoices(person: PickablePerson): RecipientChannel[] {
  return RECIPIENT_CHANNELS.filter((channel) => person.channels[channel] !== "no_address");
}

/** Whether there is more than one way to tick for this person now. */
export function hasSeveralWays(person: PickablePerson): boolean {
  return (
    canBePicked(person) &&
    RECIPIENT_CHANNELS.filter((channel) => person.channels[channel] === "available").length > 1
  );
}

export type PersonNote =
  | { kind: "block"; block: RecipientBlock }
  | { kind: "received"; received: ReceivedWarning; inCampaign: RecipientChannel[] }
  | { kind: "in_campaign"; channels: RecipientChannel[] }
  | { kind: "email_bounced" };

/**
 * The one short note on a row: why not, else the most useful thing to know.
 * Who got it before and is in this campaign as well needs both: ticking them
 * sends a second message from the same campaign.
 */
export function noteFor(person: PickablePerson): PersonNote | null {
  if (person.block !== null) return { kind: "block", block: person.block };
  const added = RECIPIENT_CHANNELS.filter(
    (channel) => person.channels[channel] === "already_added",
  );
  if (person.receivedTrack !== null) {
    return { kind: "received", received: person.receivedTrack, inCampaign: added };
  }
  if (added.length > 0) return { kind: "in_campaign", channels: added };
  return person.channels.email === "address_bounced" ? { kind: "email_bounced" } : null;
}

const shownName = (person: PickablePerson) => `${person.name}\n${person.alias ?? ""}`.toLowerCase();

/** Who shares a name with someone else: their row needs an address to tell them apart. */
export function sameNameIds(people: readonly PickablePerson[]): ReadonlySet<string> {
  const byName = new Map<string, string[]>();
  for (const person of people) {
    const name = shownName(person);
    byName.set(name, [...(byName.get(name) ?? []), person.contactId]);
  }
  return new Set([...byName.values()].filter((ids) => ids.length > 1).flat());
}
