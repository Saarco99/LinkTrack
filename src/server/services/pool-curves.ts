import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { poolCurve, poolEntry, poolListen, trackAudio } from "@/server/db/schema";
import type { HeardRun } from "@/server/domain/listening/heard";
import { clipWindow } from "@/server/domain/pool-clip";
import {
  CURVE_FROM,
  CURVE_KINDS,
  curveOf,
  readCurve,
  type Curve,
  type CurveKind,
} from "@/server/domain/pool-curve";

/*
 * Where people stop (ADR-0008 section 3). One row for each curve, with plain
 * totals. A listener's own row only says which curves they are in already.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

const MARK = { short: poolListen.shortCurve, full: poolListen.fullCurve } as const;
const MARK_FIELD = { short: "shortCurve", full: "fullCurve" } as const;

interface Sound {
  clipStart: number;
  durationMs: number | null;
}

/** Which part of the track a curve is about. Null while nobody knows how long the track is. */
function soundOfCurve(kind: CurveKind, { clipStart, durationMs }: Sound) {
  if (durationMs === null || durationMs <= 0) return null;
  if (kind === "full") return { startMs: 0, lengthMs: durationMs };
  const { startSeconds, seconds } = clipWindow(clipStart, durationMs);
  return { startMs: startSeconds * 1000, lengthMs: Math.round(seconds * 1000) };
}

/**
 * Adds somebody who went on to something else to the curves of a stay, unless
 * they are in them. The caller holds their listener side and the row of that day.
 */
export async function addToCurves(
  tx: Transaction,
  input: {
    entryId: string;
    workspaceId: string;
    userId: string;
    day: string;
    /** The upload they heard. */
    audioId: string;
    /** Already checked (planHeard). */
    runs: readonly HeardRun[];
    wentOn: boolean;
  } & Sound,
): Promise<void> {
  const { entryId, workspaceId, userId, day, audioId, runs, wentOn } = input;
  for (const kind of CURVE_KINDS) {
    if (kind === "full" && !wentOn) continue;
    const sound = soundOfCurve(kind, input);
    const theirs = sound && curveOf(runs, sound);
    if (!sound || !theirs) continue;
    const { startMs } = sound;
    const thisCurve = and(eq(poolCurve.entryId, entryId), eq(poolCurve.kind, kind));
    await tx
      .insert(poolCurve)
      .values({ entryId, workspaceId, kind, audioId, startMs, heard: theirs.map(() => 0) })
      .onConflictDoNothing();
    // From here on, everybody else of this curve waits.
    const [curve] = await tx.select().from(poolCurve).where(thisCurve).for("update");
    if (!curve) continue;
    // Another 45 seconds or another file is another curve, and everybody can be in it again.
    const goesOn =
      curve.audioId === audioId &&
      curve.startMs === startMs &&
      curve.heard.length === theirs.length;
    const version = goesOn ? curve.version : randomUUID();
    if (goesOn) {
      const [already] = await tx
        .select({ day: poolListen.day })
        .from(poolListen)
        .where(
          and(
            eq(poolListen.entryId, entryId),
            eq(poolListen.userId, userId),
            eq(MARK[kind], version),
          ),
        )
        .limit(1);
      if (already) continue;
    }
    await tx
      .update(poolCurve)
      .set({
        version,
        audioId,
        startMs,
        listeners: goesOn ? curve.listeners + 1 : 1,
        heard: theirs.map((heard, part) => (goesOn ? curve.heard[part]! : 0) + (heard ? 1 : 0)),
      })
      .where(thisCurve);
    await tx
      .update(poolListen)
      .set({ [MARK_FIELD[kind]]: version })
      .where(
        and(
          eq(poolListen.entryId, entryId),
          eq(poolListen.userId, userId),
          eq(poolListen.day, day),
        ),
      );
  }
}

/** A curve, or how many people are in it while they are too few. */
export type ShownCurve = { ready: true; curve: Curve } | { ready: false; listeners: number };
export type PoolCurves = Record<CurveKind, ShownCurve>;

/** Where people stopped in a track's newest stay; null when it was never in. Only for its artist. */
export async function poolCurves(workspaceId: string, trackId: string): Promise<PoolCurves | null> {
  const [stay] = await db()
    .select({
      entryId: poolEntry.id,
      clipStart: poolEntry.clipStartSeconds,
      audioId: trackAudio.id,
      durationMs: trackAudio.durationMs,
    })
    .from(poolEntry)
    .leftJoin(
      trackAudio,
      and(
        eq(trackAudio.workspaceId, poolEntry.workspaceId),
        eq(trackAudio.trackId, poolEntry.trackId),
      ),
    )
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  if (!stay) return null;
  const rows = await db().select().from(poolCurve).where(eq(poolCurve.entryId, stay.entryId));
  const shown = (kind: CurveKind): ShownCurve => {
    const sound = soundOfCurve(kind, stay);
    const row = rows.find((one) => one.kind === kind);
    if (!sound || !row || row.audioId !== stay.audioId || row.startMs !== sound.startMs) {
      return { ready: false, listeners: 0 };
    }
    return row.listeners < CURVE_FROM
      ? { ready: false, listeners: row.listeners }
      : { ready: true, curve: readCurve(row, sound) };
  };
  return { short: shown("short"), full: shown("full") };
}
