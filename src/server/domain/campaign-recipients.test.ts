import { describe, expect, it } from "vitest";
import {
  BY_HAND,
  canBePicked,
  channelChoices,
  dropList,
  dropPeople,
  hasSeveralWays,
  listIsPicked,
  listResult,
  matchesFilters,
  noteFor,
  pickChannel,
  pickKeys,
  pickPeople,
  pickPerson,
  sameNameIds,
  stillPicked,
  waysFor,
  type PickablePerson,
  type Picks,
} from "./campaign-recipients";
import type { ChannelStatus, RecipientChannel } from "./campaigns";

// Fictional people, example.com addresses and Ofcom's drama numbers only (CLAUDE.md §9).

function person(
  name: string,
  channels: Partial<Record<RecipientChannel, ChannelStatus>> = { email: "available" },
  rest: Partial<PickablePerson> = {},
): PickablePerson {
  const all = {
    email: "no_address",
    soundcloud: "no_address",
    trackstack: "no_address",
    instagram: "no_address",
    whatsapp: "no_address",
    ...channels,
  } as const;
  const first = (Object.keys(all) as RecipientChannel[]).find((key) => all[key] === "available");
  return {
    contactId: name.toLowerCase(),
    name: `${name} Example`,
    alias: null,
    email: `${name.toLowerCase()}@example.com`,
    instagramHandle: null,
    whatsappNumber: null,
    tags: [],
    genres: [],
    channels: all,
    defaultChannel: first ?? null,
    block: null,
    receivedTrack: null,
    ...rest,
  };
}

const NOBODY: Picks = new Map();
const mara = person("Mara", { email: "available", soundcloud: "available" });
const theo = person("Theo", { whatsapp: "available" });
const quinn = person("Quinn", { email: "available" }, { block: "do_not_contact" });
const kai = person("Kai", { email: "already_added", instagram: "available" });
const lena = person("Lena", { email: "already_added" }, { block: "already_added" });

describe("picking one person", () => {
  it("uses the usual channel, and a second press takes them off", () => {
    const picks = pickPerson(NOBODY, mara, true);
    expect(pickKeys(picks)).toEqual(["mara:email"]);
    expect(pickPerson(picks, mara, false).size).toBe(0);
  });

  it("never picks someone who opted out or is marked do not contact", () => {
    for (const block of ["opted_out", "do_not_contact"] as const) {
      const blocked = person("Quinn", { email: "available", soundcloud: "available" }, { block });
      expect(canBePicked(blocked)).toBe(false);
      expect(pickPerson(NOBODY, blocked, true).size).toBe(0);
      expect(pickChannel(NOBODY, blocked, "soundcloud", true).size).toBe(0);
      expect(pickPeople(NOBODY, [blocked], "djs").size).toBe(0);
    }
  });

  it("changes the channel, and taking the last one off takes the person off", () => {
    let picks = pickChannel(pickPerson(NOBODY, mara, true), mara, "soundcloud", true);
    expect(waysFor(mara, picks.get("mara"))).toEqual(["email", "soundcloud"]);
    picks = pickChannel(picks, mara, "email", false);
    expect(pickKeys(picks)).toEqual(["mara:soundcloud"]);
    expect(pickChannel(picks, mara, "soundcloud", false).size).toBe(0);
  });

  it("picks only a channel that can be used", () => {
    expect(pickChannel(NOBODY, kai, "email", true).size).toBe(0);
    expect(pickChannel(NOBODY, theo, "email", true).size).toBe(0);
  });

  it("says before the press how it would be sent", () => {
    expect(waysFor(theo, undefined)).toEqual(["whatsapp"]);
    expect(waysFor(lena, undefined)).toEqual([]);
    expect(channelChoices(kai)).toEqual(["email", "instagram"]);
  });

  it("knows who can be reached in several ways now", () => {
    expect(hasSeveralWays(mara)).toBe(true);
    // One way only, one of two used already, and somebody nobody may write to.
    expect([theo, kai, quinn].map(hasSeveralWays)).toEqual([false, false, false]);
    const blocked = person(
      "Quinn",
      { email: "available", soundcloud: "available" },
      { block: "opted_out" },
    );
    expect(hasSeveralWays(blocked)).toBe(false);
  });
});

describe("picking a list", () => {
  const everyone = [mara, theo, quinn, kai, lena];

  it("picks who can be picked, and not again who is in the campaign", () => {
    const picks = pickPeople(NOBODY, everyone, "djs");
    expect(pickKeys(picks)).toEqual(["mara:email", "theo:whatsapp"]);
    expect(listIsPicked(picks, "djs")).toBe(true);
    expect(listResult(everyone, 5)).toEqual({
      picked: 2,
      received: 0,
      receivedPart: 0,
      onItsWay: 0,
      inCampaign: 2,
      blocked: 1,
      notLoaded: 0,
    });
  });

  it("counts who got the track before, and who is beyond what was loaded", () => {
    const received = person("Ines", undefined, {
      receivedTrack: { channel: "email", sentAt: new Date("2026-12-03"), what: "track" },
    });
    expect(listResult([received, mara], 640)).toMatchObject({
      picked: 2,
      received: 1,
      notLoaded: 638,
    });
  });

  it("does not say that somebody got what is still on its way, or only a part", () => {
    const got = (sentAt: Date | null, what: "track" | "release" | "release_track") =>
      person("Ines", undefined, { receivedTrack: { channel: "email", sentAt, what } });
    const sent = new Date("2026-12-03");
    expect(
      listResult([got(null, "track"), got(sent, "release_track"), got(sent, "release")], 3),
    ).toMatchObject({ picked: 3, received: 1, receivedPart: 1, onItsWay: 1 });
  });

  it("counts someone who opted out after they were added as not allowed", () => {
    const left = person("Lena", { email: "already_added" }, { block: "opted_out" });
    expect(listResult([left], 1)).toMatchObject({ inCampaign: 0, blocked: 1 });
  });

  it("taken off again, leaves who was picked another way", () => {
    let picks = pickPerson(NOBODY, mara, true);
    picks = pickPeople(picks, [mara, theo], "djs");
    expect(pickKeys(dropList(picks, "djs"))).toEqual(["mara:email"]);

    picks = pickPeople(pickPeople(NOBODY, [mara, theo], "djs"), [theo], "labels");
    picks = dropList(picks, "djs");
    expect(pickKeys(picks)).toEqual(["theo:whatsapp"]);
    expect(listIsPicked(picks, "djs")).toBe(false);
    expect(dropList(picks, "labels").size).toBe(0);
  });

  it("keeps the channel chosen for someone before", () => {
    const picks = pickChannel(NOBODY, mara, "soundcloud", true);
    expect(pickKeys(pickPeople(picks, [mara], "djs"))).toEqual(["mara:soundcloud"]);
  });

  it("leaves someone off whom the artist took off by hand", () => {
    const picks = pickPerson(pickPeople(NOBODY, [mara, theo], "djs"), theo, false);
    expect(pickKeys(picks)).toEqual(["mara:email"]);
    expect(listIsPicked(picks, "djs")).toBe(true);
    expect(dropPeople(picks, [mara]).size).toBe(0);
  });
});

describe("after the server sent the page again", () => {
  const picks = pickPeople(
    pickChannel(pickPerson(NOBODY, mara, true), mara, "soundcloud", true),
    [theo],
    "djs",
  );

  it("drops what was added, also for people who are not loaded", () => {
    const people = { people: [], complete: false };
    expect(pickKeys(stillPicked(picks, people, ["mara:email", "theo:whatsapp"]))).toEqual([
      "mara:soundcloud",
    ]);
  });

  it("drops a contact who is gone, and keeps one who is only not loaded", () => {
    // Deleted, archived or merged in another tab.
    expect(pickKeys(stillPicked(picks, { people: [theo], complete: true }, []))).toEqual([
      "theo:whatsapp",
    ]);
    expect(stillPicked(picks, { people: [theo], complete: false }, []).size).toBe(2);
  });

  it("drops who cannot be picked any more, and keeps the rest", () => {
    const optedOut = { ...theo, block: "opted_out" as const };
    const next = stillPicked(picks, { people: [mara, optedOut], complete: true }, []);
    expect(pickKeys(next)).toEqual(["mara:email", "mara:soundcloud"]);
    expect(next.get("mara")?.by).toEqual(new Set([BY_HAND]));
  });
});

describe("finding people", () => {
  const sam = person("Sam", undefined, {
    alias: "DJ Harbour",
    instagramHandle: "sam.example",
    whatsappNumber: "+447700900123",
    tags: ["djs"],
    genres: ["techno"],
  });
  const finds = (q: string, rest = {}) => matchesFilters(sam, { q, tag: "", genre: "", ...rest });

  it("looks in the name, the artist name, the email, the handle and the number", () => {
    for (const query of ["sam ex", "HARBOUR", " sam@", "sam.ex", "07700 900", "+44 7700"]) {
      expect(finds(query), query).toBe(true);
    }
    expect(finds("nobody")).toBe(false);
    // Too few digits to mean a number.
    expect(finds("770")).toBe(false);
  });

  it("needs the list and the genre as well", () => {
    expect(finds("", { tag: "djs", genre: "techno" })).toBe(true);
    expect(finds("sam", { tag: "labels" })).toBe(false);
    expect(finds("sam", { genre: "house" })).toBe(false);
  });
});

describe("the note on a row", () => {
  const received = { channel: "email", sentAt: null, what: "track" } as const;

  it("says one thing, the reason first", () => {
    expect(noteFor({ ...quinn, receivedTrack: received })).toEqual({
      kind: "block",
      block: "do_not_contact",
    });
    expect(noteFor({ ...mara, receivedTrack: received })).toEqual({
      kind: "received",
      received,
      inCampaign: [],
    });
    expect(noteFor(kai)).toEqual({ kind: "in_campaign", channels: ["email"] });
    expect(noteFor(person("Ada", { email: "address_bounced", soundcloud: "available" }))).toEqual({
      kind: "email_bounced",
    });
    expect(noteFor(mara)).toBeNull();
  });

  it("says both that they got it before and that they are in this campaign", () => {
    expect(noteFor({ ...kai, receivedTrack: received })).toEqual({
      kind: "received",
      received,
      inCampaign: ["email"],
    });
  });

  it("finds people who need an address to be told apart", () => {
    const other = { ...mara, contactId: "mara-2" };
    const alias = { ...mara, contactId: "mara-3", alias: "DJ Mara" };
    expect([...sameNameIds([mara, theo, other, alias])]).toEqual(["mara", "mara-2"]);
  });
});
