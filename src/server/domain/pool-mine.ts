import { z } from "zod";
import { pageWindow, type PageWindow } from "@/lib/pages";
import { keyOrder, keyPlaceOf, type KeyPlace } from "./musical-key";

/*
 * "My tracks" in the pool (#366): which of a listener's tracks the page shows,
 * and in what order. It looks only at what the page may show: a track that has
 * left the pool has a title and a name, and no tempo or key to find it by.
 */

export const MINE_LISTS = ["all", "kept", "liked", "played"] as const;
export type MineList = (typeof MINE_LISTS)[number];
export const MINE_ORDERS = ["newest", "title", "artist", "tempo", "key"] as const;
export type MineOrder = (typeof MINE_ORDERS)[number];
export const MINE_PAGE_SIZE = 50;
export const MINE_WORDS_MAX = 200;

const mineViewSchema = z.object({
  show: z.enum(MINE_LISTS).catch("all"),
  sort: z.enum(MINE_ORDERS).catch("newest"),
  q: z
    .string()
    .transform((words) => words.trim().slice(0, MINE_WORDS_MAX))
    .catch(""),
  page: z.coerce.number().int().min(1).max(500).catch(1),
});
export type MineView = z.infer<typeof mineViewSchema>;

/** What the address asks for. Anything else that somebody types there is the usual view. */
export const readMineView = (query: unknown): MineView => mineViewSchema.parse(query);

/** The address of a view. What is usual is left out. */
export function mineAddress(view: Partial<MineView>): string {
  const query = new URLSearchParams();
  if (view.show && view.show !== "all") query.set("show", view.show);
  if (view.sort && view.sort !== "newest") query.set("sort", view.sort);
  if (view.q) query.set("q", view.q);
  if (view.page && view.page > 1) query.set("page", String(view.page));
  return query.size > 0 ? `/pool/mine?${query}` : "/pool/mine";
}

/** What these rules need of a track. */
export interface MineFacts {
  /** Null when it is withheld. */
  title: string | null;
  artist: string | null;
  /** Null too once the track has left the pool. */
  bpm: number | null;
  musicalKey: string | null;
  /** When they kept it, pressed a button and last played it. Null: they did not. */
  keptAt: Date | null;
  likedAt: Date | null;
  playedAt: Date | null;
}

const at = (time: Date | null) => time?.getTime() ?? 0;
const LIST_TIME: Record<MineList, (track: MineFacts) => number> = {
  all: ({ keptAt, likedAt, playedAt }) => Math.max(at(keptAt), at(likedAt), at(playedAt)),
  kept: ({ keptAt }) => at(keptAt),
  liked: ({ likedAt }) => at(likedAt),
  played: ({ playedAt }) => at(playedAt),
};

/** Without accents and capitals, so that "beyonce" finds "Beyoncé". */
const plain = (text: string) => text.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase();

const samePlace = (a: KeyPlace | null, b: KeyPlace | null) =>
  a !== null && b !== null && a.number === b.number && a.minor === b.minor;

/** For one search: whether every word is in the title or the name, or is the tempo or the key. */
function matcher(search: string): (track: MineFacts) => boolean {
  if (search === "") return () => true;
  // "A minor" is one key in two words.
  const wholeKey = keyPlaceOf(search);
  const words = search
    .split(/\s+/)
    .map((word) => ({ text: plain(word), tempo: Number(word), key: keyPlaceOf(word) }));
  return ({ title, artist, bpm, musicalKey }) => {
    const key = musicalKey === null ? null : keyPlaceOf(musicalKey);
    if (samePlace(wholeKey, key)) return true;
    const text = plain(`${title ?? ""} ${artist ?? ""}`);
    return words.every(
      (word) => text.includes(word.text) || bpm === word.tempo || samePlace(word.key, key),
    );
  };
}

const byText = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** What has no value for an order comes after everything that has one. */
function compare<Value>(a: Value | null, b: Value | null, how: (a: Value, b: Value) => number) {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return how(a, b);
}
const less = (a: number, b: number) => a - b;
const wheelOf = ({ musicalKey }: MineFacts) => {
  const place = musicalKey === null ? null : keyPlaceOf(musicalKey);
  return place && keyOrder(place);
};
const ORDER: Record<Exclude<MineOrder, "newest">, (a: MineFacts, b: MineFacts) => number> = {
  title: (a, b) => compare(a.title, b.title, byText.compare),
  artist: (a, b) => compare(a.artist, b.artist, byText.compare),
  tempo: (a, b) => compare(a.bpm, b.bpm, less),
  key: (a, b) => compare(wheelOf(a), wheelOf(b), less),
};

export interface MinePage<Track> {
  tracks: Track[];
  /** In this list, whatever the search. */
  inList: number;
  /** The pages of what was found. One that is not there any more is the last one. */
  window: PageWindow;
}

/** One page of a list. */
export function minePage<Track extends MineFacts>(
  all: readonly Track[],
  { show, sort, q, page }: MineView,
): MinePage<Track> {
  const time = LIST_TIME[show];
  const list = all.filter((track) => time(track) > 0);
  const found = list.filter(matcher(q));
  found.sort((a, b) => (sort === "newest" ? 0 : ORDER[sort](a, b)) || time(b) - time(a));
  const window = pageWindow(found.length, page, MINE_PAGE_SIZE);
  return {
    tracks: found.slice(window.offset, window.offset + MINE_PAGE_SIZE),
    inList: list.length,
    window,
  };
}
