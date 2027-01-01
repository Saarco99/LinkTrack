import type { NoticePath } from "@/lib/notice-paths";

/*
 * What a notification on somebody's phone says (ADR-0009). Other people see
 * phones, and the music is unreleased: a text has numbers, and never a name,
 * an address or a title.
 */

/** What somebody can switch on and off. */
export const PHONE_NEWS_KINDS = ["plays", "answers", "downloads", "pool"] as const;
export type PhoneNewsKind = (typeof PHONE_NEWS_KINDS)[number];
export type PhoneNewsSwitches = Record<PhoneNewsKind, boolean>;

/** The three about private links and catalogs. A listener has none of them. */
export const ARTIST_KINDS = ["plays", "answers", "downloads"] as const;
type ArtistKind = (typeof ARTIST_KINDS)[number];

/** What an account is asked about: what never comes has no switch. */
export const kindsOf = (account: { isArtist: boolean; hasPool: boolean }): PhoneNewsKind[] => [
  ...(account.isArtist ? ARTIST_KINDS : []),
  ...(account.hasPool ? (["pool"] as const) : []),
];

/** How many people did something in some time. */
export interface PeopleCount {
  people: number;
  /** All of it was in the catalog, which has a page of its own. */
  onlyInCatalog: boolean;
}

export interface PhoneNews extends Record<ArtistKind, PeopleCount> {
  /** Unread, and new in that time. */
  pool: { messages: number; notifications: number };
}

/** A text of ours by its name in the messages, with its numbers. */
export type PhoneText =
  | { text: ArtistKind; people: number }
  | { text: "poolMessages"; messages: number }
  | { text: "poolNotifications"; notifications: number }
  | { text: "poolBoth"; messages: number; notifications: number };

export type PhoneNotification = PhoneText & {
  kind: PhoneNewsKind;
  /** The page that a press opens. */
  path: NoticePath;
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

/** One notification for each kind that is on and has something. */
export function composePhoneNews(
  news: PhoneNews,
  switches: Readonly<PhoneNewsSwitches>,
): PhoneNotification[] {
  const artist = ARTIST_KINDS.flatMap((kind): PhoneNotification[] => {
    const { people, onlyInCatalog } = news[kind];
    if (people === 0) return [];
    return [{ kind, text: kind, people, path: onlyInCatalog ? CATALOG_PATH : ARTIST_PATHS[kind] }];
  });
  return [...artist, ...ofPool(news.pool)].filter(({ kind }) => switches[kind]);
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
