import { describe, expect, it } from "vitest";
import { mineAddress, minePage, readMineView, type MineFacts, type MineView } from "./pool-mine";

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const track = (title: string | null, facts: Partial<MineFacts> = {}): MineFacts => ({
  title,
  artist: "Nova Lights",
  bpm: null,
  musicalKey: null,
  keptAt: null,
  likedAt: at(1),
  playedAt: null,
  ...facts,
});
const view = (change: Partial<MineView> = {}): MineView => ({ ...readMineView({}), ...change });
const titles = (all: MineFacts[], change: Partial<MineView> = {}) =>
  minePage(all, view(change)).tracks.map(({ title }) => title);

describe("the address of My tracks", () => {
  it("holds the list, the order, the search and the page, and nothing that is usual", () => {
    expect(mineAddress({})).toBe("/pool/mine");
    expect(mineAddress(view())).toBe("/pool/mine");
    expect(mineAddress({ show: "kept", sort: "tempo", q: "night & day", page: 2 })).toBe(
      "/pool/mine?show=kept&sort=tempo&q=night+%26+day&page=2",
    );
  });

  it("reads anything that somebody types there", () => {
    const usual = { show: "all", sort: "newest", q: "", page: 1 };
    expect(readMineView({ show: "x", sort: "", q: ["a", "b"], page: "-3" })).toEqual(usual);
    expect(readMineView({ q: `  ${"a".repeat(300)}` }).q).toHaveLength(200);
  });
});

describe("a list of My tracks", () => {
  const all = [
    track("Kept", { likedAt: null, keptAt: at(3) }),
    track("Liked", { likedAt: at(2) }),
    track("Everything", { keptAt: at(1), likedAt: at(5), playedAt: at(4) }),
    track("Played", { likedAt: null, playedAt: at(9) }),
  ];

  it("is all of them, or those with one thing in common, by when that was", () => {
    expect(titles(all)).toEqual(["Played", "Everything", "Kept", "Liked"]);
    expect(titles(all, { show: "kept" })).toEqual(["Kept", "Everything"]);
    expect(titles(all, { show: "liked" })).toEqual(["Everything", "Liked"]);
    expect(titles(all, { show: "played" })).toEqual(["Played", "Everything"]);
  });

  it("sorts, with what has no value at the end and the newest first among equals", () => {
    const some = [
      track(null, { artist: null }),
      track("track 10", { bpm: 140, musicalKey: "C" }),
      track("Track 9", { bpm: 122, musicalKey: "8A", artist: "Ivo" }),
      track("Élan", { bpm: 122, musicalKey: "no idea", likedAt: at(2) }),
      track("Zero", { musicalKey: "Abm" }),
    ];
    expect(titles(some, { sort: "title" })).toEqual(["Élan", "Track 9", "track 10", "Zero", null]);
    expect(titles(some, { sort: "artist" })[0]).toBe("Track 9");
    expect(titles(some, { sort: "tempo" }).slice(0, 3)).toEqual(["Élan", "Track 9", "track 10"]);
    expect(titles(some, { sort: "key" }).slice(0, 3)).toEqual(["Zero", "Track 9", "track 10"]);
  });

  it("finds by title, name, tempo and key, in any spelling of them", () => {
    const some = [
      track("Night Drive", { artist: "Lena Hárt", bpm: 128, musicalKey: "A minor" }),
      track("Dream 128", { bpm: 140, musicalKey: "F#m" }),
      track(null, { artist: null }),
    ];
    const find = (q: string) => titles(some, { q });
    expect(find("drive hart")).toEqual(["Night Drive"]);
    expect(find("128")).toEqual(["Night Drive", "Dream 128"]);
    expect(find("night 140")).toEqual([]);
    for (const key of ["8A", "a minor", "drive 8a"]) expect(find(key)).toEqual(["Night Drive"]);
    expect(find("gbm")).toEqual(["Dream 128"]);
    // A tempo that nobody gave is no tempo of 0, and a search of spaces is none.
    expect(find("0")).toEqual([]);
    // Two letters are a key for one track and a part of the title of the other.
    expect(find("am")).toEqual(["Night Drive", "Dream 128"]);
  });

  it("has pages, and the last one for a page that is not there", () => {
    const many = Array.from({ length: 120 }, (_, index) => track(`Track ${index + 1}`));
    const third = minePage(many, view({ sort: "title", page: 3 }));
    expect(third).toMatchObject({ inList: 120, window: { page: 3, pageCount: 3, total: 120 } });
    expect(third.tracks).toHaveLength(20);
    expect(minePage(many, view({ page: 9 })).window.page).toBe(3);
    const found = minePage(many, view({ q: "Track 1", page: 2 }));
    expect(found).toMatchObject({ inList: 120, window: { page: 1, total: 40 } });
    expect(minePage([], view())).toMatchObject({ tracks: [], inList: 0, window: { total: 0 } });
  });
});
