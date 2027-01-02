import type { NoticePath } from "@/lib/notice-paths";

/*
 * What a notification on somebody's phone says (ADR-0009). Other people see
 * phones, and the music is unreleased: a text has numbers. Names and titles are
 * only for a device whose owner asked for them, and never from a pool.
 */

/** What somebody can switch on and off. */
export const PHONE_NEWS_KINDS = ["plays", "answers", "downloads", "pool", "privatePools"] as const;
export type PhoneNewsKind = (typeof PHONE_NEWS_KINDS)[number];
export type PhoneNewsSwitches = Record<PhoneNewsKind, boolean>;

/** The three about private links and catalogs. A listener has none of them. */
export const ARTIST_KINDS = ["plays", "answers", "downloads"] as const;
type ArtistKind = (typeof ARTIST_KINDS)[number];

/** What an account is asked about: what never comes has no switch. */
export const kindsOf = (account: {
  isArtist: boolean;
  hasPool: boolean;
  hasPrivatePools: boolean;
}): PhoneNewsKind[] => [
  ...(account.isArtist ? ARTIST_KINDS : []),
  // Messages come from tracks in private pools, too.
  ...(account.hasPool || account.hasPrivatePools ? (["pool"] as const) : []),
  ...(account.hasPrivatePools ? (["privatePools"] as const) : []),
];

/** Some of it names people and tracks, on a device whose owner asked for that. */
export const canNameSomebody = (kinds: readonly PhoneNewsKind[]): boolean =>
  ARTIST_KINDS.some((kind) => kinds.includes(kind));

/** That somebody played, answered or downloaded one track or release. */
export interface Deed {
  person: string;
  /** Null when they were deleted from the contacts. */
  name: string | null;
  subject: string;
  title: string;
  at: Date;
}

/** For the devices that show names: one person, and one title of theirs. */
export interface Named {
  name: string | null;
  others: number;
  title: string;
  moreTitles: number;
}

/** How many people did something in some time. */
export interface PeopleCount {
  people: number;
  /** All of it was in the catalog, which has a page of its own. */
  onlyInCatalog: boolean;
  named: Named | null;
}

export const NOBODY: PeopleCount = { people: 0, onlyInCatalog: false, named: null };

const countOf = (values: string[]) => new Set(values).size;

/**
 * The newest person has the name in it: a newer notification takes the place of
 * the older one, and would otherwise say again what is known.
 */
export function countDeeds({
  byLink,
  inCatalog,
}: Record<"byLink" | "inCatalog", Deed[]>): PeopleCount {
  const deeds = [...byLink, ...inCatalog].sort((a, b) => b.at.getTime() - a.at.getTime());
  const shown = deeds.find(({ name }) => name !== null) ?? deeds[0];
  if (!shown) return NOBODY;
  const people = countOf(deeds.map(({ person }) => person));
  return {
    people,
    onlyInCatalog: byLink.length === 0,
    named: {
      name: shown.name,
      others: people - 1,
      title: shown.title,
      moreTitles: countOf(deeds.map(({ subject }) => subject)) - 1,
    },
  };
}

/** Line breaks, and signs that turn the text after them around. */
const UNSEEN = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;

/** A name or title as it stands in a notification, which has little room. */
export function forNotice(text: string, longest: number): string {
  const clean = text.replace(/\s+/g, " ").replace(UNSEEN, "").trim();
  const signs = Array.from(clean);
  const short =
    signs.length > longest
      ? `${signs
          .slice(0, longest - 1)
          .join("")
          .trimEnd()}…`
      : clean;
  return RIGHT_TO_LEFT.test(short) ? `\u2068${short}\u2069` : short;
}

export interface PhoneNews extends Record<ArtistKind, PeopleCount> {
  /** Unread in the inbox, and new in that time. */
  pool: { messages: number; notifications: number };
  /** New tracks, by the time they came in. */
  privatePools: { tracks: number };
}

/** A text of ours by its name in the messages, with its numbers. */
export type PhoneText =
  | { text: ArtistKind; people: number }
  | { text: "poolMessages"; messages: number }
  | { text: "poolNotifications"; notifications: number }
  | { text: "poolBoth"; messages: number; notifications: number }
  | { text: "privateTracks"; tracks: number };

export type PhoneNotification = PhoneText & {
  kind: PhoneNewsKind;
  /** The page that a press opens. */
  path: NoticePath;
  /** Never for a pool, which promises numbers. */
  named?: Named | null;
};

const CATALOG_PATH = "/tracks/catalog/results";
const ARTIST_PATHS: Record<ArtistKind, NoticePath> = {
  // Home lists the latest of these two. Downloads are on Sent.
  plays: "/dashboard",
  answers: "/dashboard",
  downloads: "/sent",
};

function ofPool({ messages, notifications }: PhoneNews["pool"]): PhoneNotification[] {
  const kind = "pool";
  if (messages > 0) {
    const path = "/pool/inbox";
    return notifications > 0
      ? [{ kind, path, text: "poolBoth", messages, notifications }]
      : [{ kind, path, text: "poolMessages", messages }];
  }
  if (notifications === 0) return [];
  const path = "/pool/inbox?show=notifications";
  return [{ kind, path, text: "poolNotifications", notifications }];
}

const ofPrivatePools = ({ tracks }: PhoneNews["privatePools"]): PhoneNotification[] =>
  tracks === 0
    ? []
    : [{ kind: "privatePools", path: "/pool/private", text: "privateTracks", tracks }];

/** One notification for each kind that is on and has something. */
export function composePhoneNews(
  news: PhoneNews,
  switches: Readonly<PhoneNewsSwitches>,
): PhoneNotification[] {
  const artist = ARTIST_KINDS.flatMap((kind): PhoneNotification[] => {
    const { people, onlyInCatalog, named } = news[kind];
    if (people === 0) return [];
    const path = onlyInCatalog ? CATALOG_PATH : ARTIST_PATHS[kind];
    return [{ kind, text: kind, people, named, path }];
  });
  return [...artist, ...ofPool(news.pool), ...ofPrivatePools(news.privatePools)].filter(
    ({ kind }) => switches[kind],
  );
}

/**
 * A newer notification takes the place of the older one, which may be unread.
 * So its number is everything since the person last opened LinkTrack, and it
 * goes out only for the kinds that have something `fresh` in it.
 */
export function phoneNewsFor(
  { total, fresh }: { total: PhoneNews; fresh: PhoneNews },
  switches: Readonly<PhoneNewsSwitches>,
): PhoneNotification[] {
  const kinds = new Set(composePhoneNews(fresh, switches).map(({ kind }) => kind));
  return composePhoneNews(total, switches).filter(({ kind }) => kinds.has(kind));
}

/** Nobody wants a phone that moves all evening. What comes in between is in the next one. */
export const QUIET_MS = 5 * 60 * 1000;
