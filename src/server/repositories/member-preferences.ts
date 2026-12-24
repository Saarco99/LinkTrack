import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { memberPreference } from "@/server/db/schema";
import {
  resolveHomePeriod,
  resolveHomeSquares,
  type HomePeriod,
  type HomePeriodInput,
  type HomeSquareKey,
} from "@/server/domain/home-squares";
import { resolveSentTiles, sentTilesToStore, type SentTileKey } from "@/server/domain/sent-tiles";

/** The member's Sent-page squares in order, or the defaults when none were chosen. */
export async function getSentTilesChoice(
  workspaceId: string,
  userId: string,
): Promise<SentTileKey[]> {
  const [row] = await db()
    .select({ sentTiles: memberPreference.sentTiles })
    .from(memberPreference)
    .where(and(eq(memberPreference.workspaceId, workspaceId), eq(memberPreference.userId, userId)));
  return resolveSentTiles(row?.sentTiles);
}

/** Saves the member's own choice; null goes back to the defaults. */
export async function saveSentTilesChoice(
  workspaceId: string,
  userId: string,
  keys: readonly SentTileKey[] | null,
): Promise<void> {
  const sentTiles = keys === null ? null : sentTilesToStore(keys);
  await db()
    .insert(memberPreference)
    .values({ workspaceId, userId, sentTiles })
    .onConflictDoUpdate({
      target: [memberPreference.workspaceId, memberPreference.userId],
      set: { sentTiles, updatedAt: new Date() },
    });
}

export interface HomeSquaresChoice {
  squares: HomeSquareKey[];
  period: HomePeriod;
  /** The last "Start from today", also while another period shows. */
  since: Date | null;
  /** The last dates of the member's own, to start the date fields with. */
  from: string | null;
  to: string | null;
}

/** What this member's Home shows, or the defaults over all time. */
export async function getHomeSquaresChoice(
  workspaceId: string,
  userId: string,
): Promise<HomeSquaresChoice> {
  const [row] = await db()
    .select({
      homeSquares: memberPreference.homeSquares,
      homePeriod: memberPreference.homePeriod,
      homeSince: memberPreference.homeSince,
      homeFrom: memberPreference.homeFrom,
      homeTo: memberPreference.homeTo,
    })
    .from(memberPreference)
    .where(and(eq(memberPreference.workspaceId, workspaceId), eq(memberPreference.userId, userId)));
  return {
    squares: resolveHomeSquares(row?.homeSquares),
    period: resolveHomePeriod(row),
    since: row?.homeSince ?? null,
    from: row?.homeFrom ?? null,
    to: row?.homeTo ?? null,
  };
}

/** Null goes back to the defaults. */
export async function saveHomeSquares(
  workspaceId: string,
  userId: string,
  squares: readonly HomeSquareKey[] | null,
): Promise<void> {
  const homeSquares = squares === null ? null : [...squares];
  await db()
    .insert(memberPreference)
    .values({ workspaceId, userId, homeSquares })
    .onConflictDoUpdate({
      target: [memberPreference.workspaceId, memberPreference.userId],
      set: { homeSquares, updatedAt: new Date() },
    });
}

/** Only remembers which dates to count over: no activity is ever changed or deleted. */
export async function saveHomePeriod(
  workspaceId: string,
  userId: string,
  input: HomePeriodInput,
  now: Date,
): Promise<void> {
  const values =
    input.kind === "restart"
      ? { homePeriod: "since", homeSince: now }
      : input.kind === "custom"
        ? { homePeriod: "custom", homeFrom: input.from, homeTo: input.to }
        : { homePeriod: input.kind };
  await db()
    .insert(memberPreference)
    .values({ workspaceId, userId, ...values })
    .onConflictDoUpdate({
      target: [memberPreference.workspaceId, memberPreference.userId],
      set: { ...values, updatedAt: now },
    });
}
