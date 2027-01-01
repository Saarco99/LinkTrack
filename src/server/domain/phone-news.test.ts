import { expect, it } from "vitest";
import {
  canNameSomebody,
  composePhoneNews,
  countDeeds,
  forNotice,
  kindsOf,
  phoneNewsFor,
  PHONE_NEWS_KINDS,
  type Deed,
  type PhoneNews,
  type PhoneNewsSwitches,
} from "./phone-news";

const ALL: PhoneNewsSwitches = {
  plays: true,
  answers: true,
  downloads: true,
  pool: true,
  privatePools: true,
};
const named = { name: "Mara Example", others: 1, title: "Night Drive", moreTitles: 0 };
const none = { people: 0, onlyInCatalog: false, named };
const news = (some: Partial<PhoneNews> = {}): PhoneNews => ({
  plays: none,
  answers: none,
  downloads: none,
  pool: { messages: 0, notifications: 0 },
  privatePools: { tracks: 0 },
  ...some,
});

it("says nothing when there is nothing", () => {
  expect(composePhoneNews(news(), ALL)).toEqual([]);
});

it("makes one notification of each kind, however much happened", () => {
  const busy = news({
    plays: { people: 412, onlyInCatalog: false, named },
    answers: { people: 2, onlyInCatalog: false, named },
    downloads: { people: 1, onlyInCatalog: false, named },
    pool: { messages: 3, notifications: 1 },
    privatePools: { tracks: 2 },
  });
  expect(composePhoneNews(busy, ALL)).toEqual([
    { kind: "plays", text: "plays", people: 412, named, path: "/dashboard" },
    { kind: "answers", text: "answers", people: 2, named, path: "/dashboard" },
    { kind: "downloads", text: "downloads", people: 1, named, path: "/sent" },
    { kind: "pool", text: "poolBoth", messages: 3, notifications: 1, path: "/pool/inbox" },
    { kind: "privatePools", text: "privateTracks", tracks: 2, path: "/pool/private" },
  ]);
});

it("leaves out what is switched off", () => {
  const busy = news({
    plays: { people: 4, onlyInCatalog: false, named },
    answers: { people: 2, onlyInCatalog: false, named },
    pool: { messages: 3, notifications: 0 },
    privatePools: { tracks: 1 },
  });
  const kinds = (switches: Partial<PhoneNewsSwitches>) =>
    composePhoneNews(busy, { ...ALL, ...switches }).map(({ kind }) => kind);
  expect(kinds({ plays: false })).toEqual(["answers", "pool", "privatePools"]);
  expect(kinds({ pool: false, answers: false })).toEqual(["plays", "privatePools"]);
  expect(kinds({ pool: false, answers: false, privatePools: false })).toEqual(["plays"]);
});

it("opens the page that shows it", () => {
  const pathOf = (some: Partial<PhoneNews>) => composePhoneNews(news(some), ALL)[0]?.path;
  expect(pathOf({ plays: { people: 1, onlyInCatalog: true, named } })).toBe(
    "/tracks/catalog/results",
  );
  expect(pathOf({ pool: { messages: 1, notifications: 0 } })).toBe("/pool/inbox");
  expect(pathOf({ pool: { messages: 0, notifications: 2 } })).toBe(
    "/pool/inbox?show=notifications",
  );
});

it("asks each side only about what it gets", () => {
  const kinds = (isArtist: boolean, hasPool: boolean, hasPrivatePools: boolean) =>
    kindsOf({ isArtist, hasPool, hasPrivatePools });
  expect(kinds(true, false, false)).toEqual(["plays", "answers", "downloads"]);
  expect(kinds(true, true, true)).toEqual([...PHONE_NEWS_KINDS]);
  expect(kinds(false, true, false)).toEqual(["pool"]);
  // They have an inbox as well, for the messages from there.
  expect(kinds(false, false, true)).toEqual(["pool", "privatePools"]);
});

it("offers names only to somebody whose notifications can have one", () => {
  expect(canNameSomebody(["pool", "privatePools"])).toBe(false);
  expect(canNameSomebody(["plays", "pool"])).toBe(true);
});

it("has the whole number, for the kinds that have something new", () => {
  const total = news({
    plays: { people: 7, onlyInCatalog: false, named },
    answers: { people: 2, onlyInCatalog: false, named },
    pool: { messages: 3, notifications: 1 },
  });
  const fresh = news({
    plays: { people: 1, onlyInCatalog: true, named },
    pool: { messages: 0, notifications: 1 },
  });
  expect(phoneNewsFor({ total, fresh }, ALL)).toEqual([
    { kind: "plays", text: "plays", people: 7, named, path: "/dashboard" },
    { kind: "pool", text: "poolBoth", messages: 3, notifications: 1, path: "/pool/inbox" },
  ]);
  expect(phoneNewsFor({ total, fresh: news() }, ALL)).toEqual([]);
  expect(phoneNewsFor({ total, fresh }, { ...ALL, plays: false, pool: false })).toEqual([]);
});

const deed = (person: string, title: string, minute: number, more: Partial<Deed> = {}): Deed => ({
  person,
  name: person,
  subject: title,
  title,
  at: new Date(Date.UTC(2027, 0, 1, 12, minute)),
  ...more,
});

it("counts each person and each title once, and names the newest", () => {
  const byLink = [deed("Mara", "Night Drive", 1), deed("Jonas", "Night Drive", 5)];
  const inCatalog = [deed("Mara", "Night Drive", 2), deed("Mara", "Low Sun", 3)];
  expect(countDeeds({ byLink, inCatalog })).toEqual({
    people: 2,
    onlyInCatalog: false,
    named: { name: "Jonas", others: 1, title: "Night Drive", moreTitles: 1 },
  });
  expect(countDeeds({ byLink: [], inCatalog })).toEqual({
    people: 1,
    onlyInCatalog: true,
    named: { name: "Mara", others: 0, title: "Low Sun", moreTitles: 1 },
  });
  expect(countDeeds({ byLink: [], inCatalog: [] })).toMatchObject({
    people: 0,
    onlyInCatalog: false,
  });
});

it("names somebody who still is a contact, and nobody when there is none", () => {
  const erased = deed("x", "Low Sun", 9, { name: null });
  const byLink = [erased, deed("Mara", "Night Drive", 1)];
  expect(countDeeds({ byLink, inCatalog: [] }).named).toEqual({
    name: "Mara",
    others: 1,
    title: "Night Drive",
    moreTitles: 1,
  });
  expect(countDeeds({ byLink: [erased], inCatalog: [] }).named).toEqual({
    name: null,
    others: 0,
    title: "Low Sun",
    moreTitles: 0,
  });
});

it("keeps a name short and in its own direction", () => {
  expect(forNotice("Mara Example", 30)).toBe("Mara Example");
  expect(forNotice("  Mara\n\tExample ", 30)).toBe("Mara Example");
  expect(forNotice("a".repeat(31), 30)).toBe(`${"a".repeat(29)}…`);
  expect(forNotice("Anna Maria Example", 11)).toBe("Anna Maria…");
  expect(forNotice("🎧".repeat(31), 30)).toBe(`${"🎧".repeat(29)}…`);
  // The sentence around it stays English, so its words stay in their order.
  expect(forNotice("נועה", 30)).toBe("\u2068נועה\u2069");
  // A name cannot turn the rest of the sentence around.
  expect(forNotice("Mara\u202E Example", 30)).toBe("Mara Example");
});
