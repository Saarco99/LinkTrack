import { z } from "zod";

/**
 * The squares the Sent page can show. Every outcome is first-party (ADR-0002):
 * "went to SoundCloud" is a press on the SoundCloud link, an open that is
 * never counted as a play, because nothing on soundcloud.com is visible here.
 */
export const SENT_TILE_KEYS = [
  "sent",
  "people",
  "sent7",
  "sent30",
  "opened",
  "wentToSoundCloud",
  "played",
  "completed",
  "downloaded",
  "feedback",
  "willPlay",
  "replied",
  "needsAttention",
  "bounced",
  "emailsLeft",
] as const;
export type SentTileKey = (typeof SENT_TILE_KEYS)[number];

/** The squares the page showed before they could be chosen. */
export const DEFAULT_SENT_TILES: readonly SentTileKey[] = [
  "sent7",
  "sent30",
  "opened",
  "played",
  "completed",
  "feedback",
  "replied",
  "emailsLeft",
];

/** Squares that describe the email accounts, so the message filters cannot apply. */
const UNFILTERED_TILES = new Set<SentTileKey>(["emailsLeft"]);

/** Outcomes counted once per person reached, shown with their share of them. */
const SHARE_TILES = new Set<SentTileKey>([
  "opened",
  "wentToSoundCloud",
  "played",
  "completed",
  "downloaded",
  "feedback",
  "willPlay",
  "replied",
]);

export const sentTilesSchema = z
  .array(z.enum(SENT_TILE_KEYS))
  .max(SENT_TILE_KEYS.length)
  .refine((keys) => new Set(keys).size === keys.length, { message: "duplicate" });

/**
 * The stored choice, or the defaults when there is none. Keys this version no
 * longer knows are dropped, so a removed square never breaks the page.
 */
export function resolveSentTiles(stored: readonly string[] | null | undefined): SentTileKey[] {
  if (!stored) return [...DEFAULT_SENT_TILES];
  const known = new Set<string>(SENT_TILE_KEYS);
  return [...new Set(stored)].filter((key): key is SentTileKey => known.has(key));
}

/** Null keeps the member on the defaults, so later changes to them still reach them. */
export function sentTilesToStore(keys: readonly SentTileKey[]): SentTileKey[] | null {
  const sameAsDefault =
    keys.length === DEFAULT_SENT_TILES.length &&
    keys.every((key, index) => key === DEFAULT_SENT_TILES[index]);
  return sameAsDefault ? null : [...keys];
}

/** The editor's list: the chosen squares in their order, then the others. */
export function sentTilesEditorOrder(
  selected: readonly SentTileKey[],
): { key: SentTileKey; shown: boolean }[] {
  const shown = new Set(selected);
  return [
    ...selected.map((key) => ({ key, shown: true })),
    ...SENT_TILE_KEYS.filter((key) => !shown.has(key)).map((key) => ({ key, shown: false })),
  ];
}

/** Counted over the messages that match the Sent page's filters. */
export interface SentTileCounts {
  sentMessages: number;
  sentLast7Days: number;
  sentLast30Days: number;
  /** Campaign recipients with at least one sent message: the base of every share. */
  sentRecipients: number;
  opened: number;
  wentToSoundCloud: number;
  played: number;
  completed: number;
  downloaded: number;
  feedback: number;
  willPlay: number;
  replied: number;
  /** Messages that failed or may not have arrived, bounced ones included. */
  needsAttention: number;
  /** Emails that came back undelivered. */
  bounced: number;
  /** Across every active email account; the filters do not apply. */
  emailsLeftToday: number;
}

export type SentTile =
  | { key: SentTileKey; kind: "count"; value: number; filtered: boolean }
  | {
      key: SentTileKey;
      kind: "share";
      value: number;
      total: number;
      /** Null when nobody was reached, rather than a misleading 0 %. */
      percent: number | null;
      filtered: true;
    };

function countOf(counts: SentTileCounts, key: SentTileKey): number {
  switch (key) {
    case "sent":
      return counts.sentMessages;
    case "people":
      return counts.sentRecipients;
    case "sent7":
      return counts.sentLast7Days;
    case "sent30":
      return counts.sentLast30Days;
    case "opened":
      return counts.opened;
    case "wentToSoundCloud":
      return counts.wentToSoundCloud;
    case "played":
      return counts.played;
    case "completed":
      return counts.completed;
    case "downloaded":
      return counts.downloaded;
    case "feedback":
      return counts.feedback;
    case "willPlay":
      return counts.willPlay;
    case "replied":
      return counts.replied;
    case "needsAttention":
      return counts.needsAttention;
    case "bounced":
      return counts.bounced;
    case "emailsLeft":
      return counts.emailsLeftToday;
  }
}

export function computeSentTiles(counts: SentTileCounts, keys: readonly SentTileKey[]): SentTile[] {
  return keys.map((key) => {
    const value = countOf(counts, key);
    if (!SHARE_TILES.has(key)) {
      return { key, kind: "count", value, filtered: !UNFILTERED_TILES.has(key) };
    }
    const total = counts.sentRecipients;
    return {
      key,
      kind: "share",
      value,
      total,
      percent: total === 0 ? null : Math.round((value / total) * 100),
      filtered: true,
    };
  });
}

/** What is left to send today, summed over each account's rolling 24-hour cap. */
export function emailsLeftToday(
  accounts: readonly { dailyCap: number; usedInWindow: number }[],
): number {
  return accounts.reduce(
    (total, account) => total + Math.max(0, account.dailyCap - account.usedInWindow),
    0,
  );
}
