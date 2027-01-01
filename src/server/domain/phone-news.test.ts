import { expect, it } from "vitest";
import {
  composePhoneNews,
  kindsOf,
  phoneNewsFor,
  PHONE_NEWS_KINDS,
  type PhoneNews,
  type PhoneNewsSwitches,
} from "./phone-news";

const ALL: PhoneNewsSwitches = { plays: true, answers: true, downloads: true, pool: true };
const none = { people: 0, onlyInCatalog: false };
const news = (some: Partial<PhoneNews> = {}): PhoneNews => ({
  plays: none,
  answers: none,
  downloads: none,
  pool: { messages: 0, notifications: 0 },
  ...some,
});

it("says nothing when there is nothing", () => {
  expect(composePhoneNews(news(), ALL)).toEqual([]);
});

it("makes one notification of each kind, however much happened", () => {
  const busy = news({
    plays: { people: 412, onlyInCatalog: false },
    answers: { people: 2, onlyInCatalog: false },
    downloads: { people: 1, onlyInCatalog: false },
    pool: { messages: 3, notifications: 1 },
  });
  expect(composePhoneNews(busy, ALL)).toEqual([
    { kind: "plays", text: "plays", people: 412, path: "/dashboard" },
    { kind: "answers", text: "answers", people: 2, path: "/dashboard" },
    { kind: "downloads", text: "downloads", people: 1, path: "/sent" },
    { kind: "pool", text: "poolBoth", messages: 3, notifications: 1, path: "/pool/inbox" },
  ]);
});

it("leaves out what is switched off", () => {
  const busy = news({
    plays: { people: 4, onlyInCatalog: false },
    answers: { people: 2, onlyInCatalog: false },
    pool: { messages: 3, notifications: 0 },
  });
  const kinds = (switches: Partial<PhoneNewsSwitches>) =>
    composePhoneNews(busy, { ...ALL, ...switches }).map(({ kind }) => kind);
  expect(kinds({ plays: false })).toEqual(["answers", "pool"]);
  expect(kinds({ pool: false, answers: false })).toEqual(["plays"]);
  expect(kinds({ plays: false, answers: false, downloads: false, pool: false })).toEqual([]);
});

it("opens the page that shows it", () => {
  const pathOf = (some: Partial<PhoneNews>) => composePhoneNews(news(some), ALL)[0]?.path;
  expect(pathOf({ plays: { people: 1, onlyInCatalog: true } })).toBe("/tracks/catalog/results");
  expect(pathOf({ pool: { messages: 1, notifications: 0 } })).toBe("/pool/inbox");
  expect(pathOf({ pool: { messages: 0, notifications: 2 } })).toBe(
    "/pool/inbox?show=notifications",
  );
});

it("asks each side only about what it gets", () => {
  expect(kindsOf({ isArtist: true, hasPool: false })).toEqual(["plays", "answers", "downloads"]);
  expect(kindsOf({ isArtist: true, hasPool: true })).toEqual([...PHONE_NEWS_KINDS]);
  expect(kindsOf({ isArtist: false, hasPool: true })).toEqual(["pool"]);
});

it("has the whole number, for the kinds that have something new", () => {
  const total = news({
    plays: { people: 7, onlyInCatalog: false },
    answers: { people: 2, onlyInCatalog: false },
    pool: { messages: 3, notifications: 1 },
  });
  const fresh = news({
    plays: { people: 1, onlyInCatalog: true },
    pool: { messages: 0, notifications: 1 },
  });
  expect(phoneNewsFor({ total, fresh }, ALL)).toEqual([
    { kind: "plays", text: "plays", people: 7, path: "/dashboard" },
    { kind: "pool", text: "poolBoth", messages: 3, notifications: 1, path: "/pool/inbox" },
  ]);
  expect(phoneNewsFor({ total, fresh: news() }, ALL)).toEqual([]);
  expect(phoneNewsFor({ total, fresh }, { ...ALL, plays: false, pool: false })).toEqual([]);
});
