import { expect, it } from "vitest";
import { bellNewsOf, bellsWithin, type BellRow } from "./contact-bell";

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 12, minute));
const row = (more: Partial<BellRow> = {}): BellRow => ({
  person: "mara",
  name: "Mara Example",
  since: at(0),
  subject: "night-drive",
  of: "track",
  title: "Night Drive",
  openedAt: null,
  playedAt: null,
  path: "/sent",
  ...more,
});
const short = (news: ReturnType<typeof bellNewsOf>) =>
  news.map(({ person, subject, what, at: time }) => [person, subject, what, time.getUTCMinutes()]);

it("is the first open and the first play, once for each person and track", () => {
  const rows = [
    // By two links and in the catalog: one person, one track.
    row({ openedAt: at(7), playedAt: at(9) }),
    row({ openedAt: at(5) }),
    row({ playedAt: at(8), path: "/tracks/catalog/results" }),
    row({ subject: "low-sun", openedAt: at(6) }),
    row({ person: "jonas", openedAt: at(10) }),
  ];
  const news = bellNewsOf(rows);
  expect(short(news)).toEqual([
    ["mara", "night-drive", "opened", 5],
    ["mara", "low-sun", "opened", 6],
    ["mara", "night-drive", "played", 8],
    ["jonas", "night-drive", "opened", 10],
  ]);
  expect(news[2]!.path).toBe("/tracks/catalog/results");
});

it("says nothing about the time before the bell, and a second time is no first time", () => {
  const earlier = row({ since: at(6), openedAt: at(5) });
  const again = row({ since: at(6), openedAt: at(8), playedAt: at(9) });
  expect(short(bellNewsOf([earlier, again]))).toEqual([["mara", "night-drive", "played", 9]]);
});

it("is in one window only, and a play says that they opened the page too", () => {
  const news = bellNewsOf([
    row({ openedAt: at(2), playedAt: at(3) }),
    row({ person: "jonas", openedAt: at(3), playedAt: at(6) }),
  ]);
  const within = (after: number, until: number) =>
    short(bellsWithin(news, { after: at(after), until: at(until) }));
  expect(within(1, 4)).toEqual([
    ["mara", "night-drive", "played", 3],
    ["jonas", "night-drive", "opened", 3],
  ]);
  expect(within(4, 6)).toEqual([["jonas", "night-drive", "played", 6]]);
  expect(within(6, 9)).toEqual([]);
});
