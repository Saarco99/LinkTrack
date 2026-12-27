import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { track } from "@/server/db/schema";
import type { Executor } from "./messages";
import { trackIsReady } from "./releases";
import { countPeopleWaiting } from "./waiting-messages";

export type AudioRemoval<T> =
  | { ok: true; removed: T }
  | { ok: false; error: "not_found" }
  /** Nothing was removed: this many people would get an empty page, so the artist is asked. */
  | { ok: false; error: "people_wait"; people: number };

export type RemoveAudioResult = { ok: true } | Extract<AudioRemoval<never>, { ok: false }>;

/** Thrown to undo the removal, so nothing is gone before the artist said yes. */
class PeopleWait extends Error {
  constructor(readonly people: number) {
    super("people wait for this audio");
  }
}

/**
 * Removes a file or a link of a track. When the track then has nothing left
 * to play while messages about it wait, the removal is undone and the number
 * of people comes back, unless the artist agreed to at least that many. The
 * track is locked, so a file and a link removed at the same moment cannot
 * both count on each other. `remove` returns null when it is gone already.
 */
export async function removeAudioOf<T>(
  workspaceId: string,
  trackId: string,
  agreedPeople: number,
  remove: (tx: Executor) => Promise<T | null>,
): Promise<AudioRemoval<T>> {
  const thisTrack = and(
    eq(track.workspaceId, workspaceId),
    eq(track.id, trackId),
    // The sample track has no audio of its own.
    eq(track.isSample, false),
  );
  try {
    return await db().transaction(async (tx) => {
      const [locked] = await tx.select({ id: track.id }).from(track).where(thisTrack).for("update");
      if (!locked) return { ok: false, error: "not_found" };
      const plays = async () => {
        const [row] = await tx.select({ ready: trackIsReady }).from(track).where(thisTrack);
        return row?.ready ?? false;
      };
      const played = await plays();
      const removed = await remove(tx);
      if (removed === null) return { ok: false, error: "not_found" };
      if (played && !(await plays())) {
        const people = await countPeopleWaiting(tx, workspaceId, { trackId });
        if (people > agreedPeople) throw new PeopleWait(people);
      }
      return { ok: true, removed };
    });
  } catch (error) {
    if (error instanceof PeopleWait) {
      return { ok: false, error: "people_wait", people: error.people };
    }
    throw error;
  }
}
