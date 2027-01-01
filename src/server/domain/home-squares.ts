import { z } from "zod";
import { calendarDaySchema } from "./calendar-day";
import { localDateIn } from "./release-day";
import { startOfLocalDay } from "./send-window";

/*
 * The four squares on Home (maintainer request, 2026-12-24): each member
 * picks what they show and which dates the activity ones cover.
 */

/** "played" follows play.ts: more than 5 seconds heard, never a SoundCloud press. */
export const HOME_SQUARE_KEYS = [
  "sent",
  "opened",
  "played",
  "feedback",
  "replied",
  "downloaded",
  "tracks",
  "contacts",
  "awaiting",
] as const;
export type HomeSquareKey = (typeof HOME_SQUARE_KEYS)[number];

export const HOME_SQUARE_COUNT = 4;

export const DEFAULT_HOME_SQUARES: readonly HomeSquareKey[] = [
  "sent",
  "played",
  "replied",
  "awaiting",
];

/** What there is right now: dates do not apply. */
const NOW_SQUARES = new Set<HomeSquareKey>(["tracks", "contacts", "awaiting"]);

export function isNowSquare(key: HomeSquareKey): boolean {
  return NOW_SQUARES.has(key);
}

export const homeSquaresSchema = z
  .array(z.enum(HOME_SQUARE_KEYS))
  .length(HOME_SQUARE_COUNT)
  .refine((keys) => new Set(keys).size === keys.length, { message: "duplicate" });

/**
 * The stored choice, or the defaults. A square this version no longer has
 * makes room for a default one, so the row is always full.
 */
export function resolveHomeSquares(stored: readonly string[] | null | undefined): HomeSquareKey[] {
  const known = new Set<string>(HOME_SQUARE_KEYS);
  const kept = (stored ?? []).filter((key): key is HomeSquareKey => known.has(key));
  return [...new Set([...kept, ...DEFAULT_HOME_SQUARES, ...HOME_SQUARE_KEYS])].slice(
    0,
    HOME_SQUARE_COUNT,
  );
}

/** Puts a square in one place; if it already shows elsewhere, the two swap. */
export function withHomeSquare(
  squares: readonly HomeSquareKey[],
  index: number,
  key: HomeSquareKey,
): HomeSquareKey[] {
  const replaced = squares[index];
  return squares.map((square, position) => {
    if (position === index) return key;
    return square === key && replaced ? replaced : square;
  });
}

const PRESETS = ["today", "7d", "30d", "year", "all"] as const;
export const HOME_PERIOD_KINDS = [...PRESETS, "since", "custom"] as const;
export type HomePeriodKind = (typeof HOME_PERIOD_KINDS)[number];

export type HomePeriod =
  | { kind: (typeof PRESETS)[number] }
  /** From the day "Start from today" was pressed, a button Home had until 2027. */
  | { kind: "since"; since: Date }
  /** Whole days in the artist's time zone, both included; no `to` is until now. */
  | { kind: "custom"; from: string; to: string | null };

/** The saved columns. The last start and dates stay when another period is picked. */
export interface StoredHomePeriod {
  homePeriod: string | null;
  homeSince: Date | null;
  homeFrom: string | null;
  homeTo: string | null;
}

export function resolveHomePeriod(stored: StoredHomePeriod | undefined): HomePeriod {
  const kind = HOME_PERIOD_KINDS.find((known) => known === stored?.homePeriod);
  if (!stored || !kind) return { kind: "all" };
  if (kind === "since") {
    return stored.homeSince ? { kind, since: stored.homeSince } : { kind: "all" };
  }
  if (kind === "custom") {
    return stored.homeFrom ? { kind, from: stored.homeFrom, to: stored.homeTo } : { kind: "all" };
  }
  return { kind };
}

/** "since" goes back to the start that was saved; nothing saves a new one. */
export const homePeriodInputSchema = z.union([
  z.object({ kind: z.enum([...PRESETS, "since"]) }),
  z
    .object({
      kind: z.literal("custom"),
      from: calendarDaySchema,
      to: calendarDaySchema.nullable(),
    })
    .refine(({ from, to }) => to === null || from <= to, { message: "order" }),
]);
export type HomePeriodInput = z.infer<typeof homePeriodInputSchema>;

/** From `from` on and before `before`; null leaves that side open. */
export interface HomeRange {
  from: Date | null;
  before: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The midnight that began the day of a moment, on the clock of `timeZone`. */
function startOfDayOf(moment: Date, timeZone: string): Date {
  return startOfLocalDay(localDateIn(moment, timeZone), timeZone);
}

export function homePeriodRange(period: HomePeriod, now: Date, timeZone: string): HomeRange {
  switch (period.kind) {
    case "all":
      return { from: null, before: null };
    case "today":
      return { from: startOfDayOf(now, timeZone), before: null };
    case "7d":
      return { from: new Date(now.getTime() - 7 * DAY_MS), before: null };
    case "30d":
      return { from: new Date(now.getTime() - 30 * DAY_MS), before: null };
    case "year": {
      const year = localDateIn(now, timeZone).slice(0, 4);
      return { from: startOfLocalDay(`${year}-01-01`, timeZone), before: null };
    }
    case "since":
      return { from: startOfDayOf(period.since, timeZone), before: null };
    case "custom":
      return {
        from: startOfLocalDay(period.from, timeZone),
        before: period.to === null ? null : startOfLocalDay(period.to, timeZone, 1),
      };
  }
}
