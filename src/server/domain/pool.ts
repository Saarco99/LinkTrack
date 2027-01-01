import { z } from "zod";
import { audioLimits } from "./audio";
import { GENRES, type Genre } from "./genres";
import type { EffectivePlan } from "./plans";
import { CHART_IS_SHOWN } from "./pool-chart";
import { poolDownloadsSchema, type PoolDownloadFile, type PoolDownloads } from "./pool-download";
import { trackInputSchema } from "./tracks";

/** How long a track may stay, in days. The first one offered is the middle one. */
export const POOL_DAYS = [7, 14, 30] as const;
export const DEFAULT_POOL_DAYS = 14;

/** A track that was in the pool comes back after this, so that the time means something. */
export const POOL_REST_DAYS = 30;

/** A track that fewer people than this played may go in again at once, one time. */
export const SECOND_CHANCE_BELOW = 5;

/** The newest stay of a track, for `getsSecondChance`. */
export interface LastStay {
  /** It would have to wait for the end of `POOL_REST_DAYS`. */
  rests: boolean;
  /** Its time ran out; nobody took it out before. */
  stayedToItsEnd: boolean;
  takenOutByAdmin: boolean;
  wasSecondChance: boolean;
  /** Everybody who played it, also those who deleted their account. */
  listeners: number;
}

/** Nobody is to blame when few people were there: the track need not rest. */
export const getsSecondChance = (stay: LastStay): boolean =>
  stay.rests &&
  stay.stayedToItsEnd &&
  !stay.takenOutByAdmin &&
  !stay.wasSecondChance &&
  stay.listeners < SECOND_CHANCE_BELOW;

/**
 * The text an artist agrees to when a track goes in: the rights, and since 2
 * also that AI did not make it. Another meaning is another number. A track
 * that is in already stays, and its artist is asked at its next stay.
 */
export const STATEMENT_VERSION = 2;
export const agreedToAiRule = (statementVersion: number): boolean => statementVersion >= 2;

const TRACKS_AT_ONCE: Record<EffectivePlan, number> = {
  basic: 1,
  personal: 1,
  pro: 3,
  max: 10,
  unlimited: 10,
};
/** How many of a workspace's tracks may be in the pool at the same time. */
export const poolTracksAllowed = (plan: EffectivePlan): number => TRACKS_AT_ONCE[plan];

/**
 * The most the pool sends in a day (UTC), because the traffic costs money: to
 * one listener, more than 300 full tracks of 6 minutes at 128 kbit/s; of one
 * stay, more than 7,000. A track without its lighter copy reaches them after 150
 * and 3,000. Beyond that it is no listening.
 */
export const LISTENER_BYTES_A_DAY = 2 * 1024 ** 3;
export const ENTRY_BYTES_A_DAY = 40 * 1024 ** 3;

const optionalGenre = z.preprocess(
  (value) => value || null,
  z.enum(GENRES, { error: "invalidChoice" }).nullable(),
);

const clipStart = z.coerce
  .number({ error: "invalidChoice" })
  .int({ error: "invalidChoice" })
  .min(0, { error: "invalidChoice" })
  .max(audioLimits.maxDurationMs / 1000, { error: "invalidChoice" });
/** Where the short of a track that is in starts from now on. */
export const clipStartSchema = z.object({ clipStart });

export const putInPoolSchema = z
  .object({
    mainGenre: z.enum(GENRES, { error: "required" }),
    secondGenre: optionalGenre,
    thirdGenre: optionalGenre,
    days: z.coerce
      .number()
      .refine((days) => POOL_DAYS.some((offered) => offered === days), { error: "invalidChoice" }),
    // The track's own: its page has the same two fields.
    bpm: trackInputSchema.shape.bpm,
    musicalKey: trackInputSchema.shape.musicalKey,
    /** Missing for a track without a waveform to choose on, or too short for it. */
    clipStart: z.preprocess((value) => (value === "" ? undefined : value), clipStart.optional()),
    // A box that is not ticked is not sent.
    messages: z.literal("yes").optional(),
    ...poolDownloadsSchema.shape,
    // The version, so that a page with an older text cannot agree to this one.
    rights: z.literal(String(STATEMENT_VERSION), { error: "required" }),
  })
  .transform((sent) => ({
    genres: [...new Set([sent.mainGenre, sent.secondGenre, sent.thirdGenre])].filter(
      (id) => id !== null,
    ),
    days: sent.days,
    bpm: sent.bpm ?? null,
    musicalKey: sent.musicalKey ?? null,
    clipStart: sent.clipStart,
    takesMessages: sent.messages === "yes",
    downloads: sent.downloads,
    downloadFile: sent.downloadFile,
  }));
export interface PutInPoolInput {
  genres: Genre[];
  days: number;
  /** Saved for the track itself. Null empties it; left out, it stays as it is. */
  bpm?: number | null | undefined;
  musicalKey?: string | null | undefined;
  /** Where its short starts, in seconds; worked out when the artist chose nothing. */
  clipStart?: number | undefined;
  /** Left out, listeners may write. */
  takesMessages?: boolean | undefined;
  /** Left out, listeners have to ask, and get the MP3. */
  downloads?: PoolDownloads | undefined;
  downloadFile?: PoolDownloadFile | undefined;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("&", "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Other ways to write a genre of the list. */
const ALSO: Partial<Record<Genre, readonly string[]>> = {
  afro_house: ["afro"],
  breaks: ["breakbeat", "breakbeats"],
  disco: ["nu disco"],
  drum_and_bass: ["drum n bass", "drum bass", "dnb", "db", "jungle", "liquid"],
  garage: ["ukg", "2 step"],
  hip_hop: ["hiphop", "rap", "trap"],
  melodic_techno: ["melodic house techno", "melodic house", "melodic"],
  minimal_house: ["minimal deep tech", "deep tech", "microhouse", "micro house"],
  psytrance: ["psy trance", "psy"],
  rnb: ["rb", "r n b"],
  electronica: ["electronic", "idm", "downtempo"],
};

/**
 * The genre of the list closest to what the artist typed for the track, to
 * offer first. The longest name found wins, so "Deep House / Techno" is deep
 * house and not house.
 */
export function closestGenre(typed: string | null): Genre | null {
  const text = ` ${words(typed ?? "")} `;
  let best: { genre: Genre; length: number } | null = null;
  for (const id of GENRES) {
    if (id === "other") continue;
    for (const name of [id.replaceAll("_", " "), ...(ALSO[id] ?? [])]) {
      if (text.includes(` ${name} `) && name.length > (best?.length ?? 0)) {
        best = { genre: id, length: name.length };
      }
    }
  }
  return best?.genre ?? null;
}

/** "3 days left", "5 hours left", or the last hour. Rounded down: never more than there is. */
export function timeLeft(ms: number): { unit: "days" | "hours" | "soon"; count: number } {
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 48) return { unit: "days", count: Math.floor(hours / 24) };
  return hours >= 1 ? { unit: "hours", count: hours } : { unit: "soon", count: 0 };
}

const ORDERS = ["forYou", "new", "top", "ending"] as const;
export type PoolOrder = (typeof ORDERS)[number];
/** The pool opens with this one, and so does an address with an order that is not there. */
export const FIRST_ORDER: PoolOrder = ORDERS[0];
export const POOL_ORDERS: readonly PoolOrder[] = ORDERS.filter(
  (order) => order !== "top" || CHART_IS_SHOWN,
);
