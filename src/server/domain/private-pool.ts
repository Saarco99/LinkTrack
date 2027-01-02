import { z } from "zod";
import { plainWord } from "./page-words";
import type { EffectivePlan } from "./plans";

/**
 * Private pools (ADR-0012). `off`: none exist for anybody. `testers`: only for
 * platform admins and the people on the list of testers. `open`: for everybody.
 */
export const PRIVATE_POOLS_MODES = ["off", "testers", "open"] as const;
export type PrivatePoolsMode = (typeof PRIVATE_POOLS_MODES)[number];

/** Who may add tracks to a pool. Whoever made it and the managers always may. */
export const PRIVATE_POOL_ADDERS = ["everybody", "managers"] as const;
export type PrivatePoolAdders = (typeof PRIVATE_POOL_ADDERS)[number];

export const PRIVATE_POOL_NAME_MAX = 40;
/** On one line, and short enough for a phone and a messenger. */
const poolName = plainWord(PRIVATE_POOL_NAME_MAX).min(1, { error: "required" });
export const privatePoolInputSchema = z.object({
  name: poolName,
  adders: z.enum(PRIVATE_POOL_ADDERS, { error: "required" }),
});

/** For whom an invitation is, in the words of whoever makes it. */
export const INVITED_NAME_MAX = 40;
export const invitedNameSchema = plainWord(INVITED_NAME_MAX).min(1);

/** What somebody sends to a person they invite. */
export const joinPageUrl = (appUrl: string, token: string): string =>
  `${appUrl.replace(/\/+$/, "")}/join/${token}`;

/** An invitation works for this long. */
export const INVITE_DAYS = 14;

/** In one pool, on every plan. */
export const PRIVATE_POOL_TRACKS = 200;

/**
 * The most that one person is sent of private pools in a day (UTC), as in the
 * track pool, but from their first sound on: they were invited, so there is no
 * first day with shorts alone. The lighter copy has 320 kbit/s. Of one track
 * that is 40 times a track of 6 minutes, or the longest set there may be (3
 * hours) once with a good part of it again. Of all tracks together it is 15
 * hours of music. Beyond that it is no listening.
 */
export const PRIVATE_TRACK_BYTES_A_DAY = 600 * 1024 ** 2;
export const PRIVATE_LISTENER_BYTES_A_DAY = 2 * 1024 ** 3;

export interface PrivatePoolLimits {
  pools: number;
  /** In one pool, with the one who made it. */
  people: number;
}

const LIMITS: Record<EffectivePlan, PrivatePoolLimits> = {
  basic: { pools: 0, people: 0 },
  personal: { pools: 0, people: 0 },
  pro: { pools: 1, people: 50 },
  max: { pools: 5, people: 200 },
  unlimited: { pools: 5, people: 200 },
};
/** What a workspace may make. Being in somebody else's pool is free on every plan. */
export const privatePoolLimits = (plan: EffectivePlan): PrivatePoolLimits => LIMITS[plan];

export type PrivatePoolRole = "maker" | "manager" | "member";

/** Everything somebody may do in a pool besides hearing it, which all of them may. */
export interface PrivatePoolRights {
  addTracks: boolean;
  /** Any track, not only their own. */
  takeOutTracks: boolean;
  /** Invite, and take an invitation back. */
  invite: boolean;
  /** Name managers, rename the pool, say who may add, and close it. */
  run: boolean;
  /** Whoever made the pool closes it instead. */
  leave: boolean;
}

export function privatePoolRights(
  role: PrivatePoolRole,
  adders: PrivatePoolAdders,
): PrivatePoolRights {
  const manages = role !== "member";
  return {
    addTracks: manages || adders === "everybody",
    takeOutTracks: manages,
    invite: manages,
    run: role === "maker",
    leave: role !== "maker",
  };
}

/** Whether one person may take another out of the pool. Leaving is not this. */
export const mayTakeOut = (role: PrivatePoolRole, other: PrivatePoolRole): boolean =>
  (role === "maker" && other !== "maker") || (role === "manager" && other === "member");
