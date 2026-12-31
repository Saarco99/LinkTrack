import "server-only";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, notExists, sql, type SQL } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { ProgramError } from "@/server/audio/programs";
import { db } from "@/server/db/client";
import { poolClip, poolCopy, poolEntry, trackAudio, workspace } from "@/server/db/schema";
import { deleteUpload, newStorageKey, uploadPath } from "@/server/storage/uploads";
import { isIn } from "./pool";
import { ENCODING_SUFFIX } from "./stream-copies";

/*
 * What the worker makes of a track for as long as it is in the pool: its short
 * (pool-clips.ts) and a lighter copy of the whole track (pool-copies.ts). Here
 * is what the two have in common: one file at a time, a row for each that also
 * remembers a failure, and nothing left behind.
 */

const log = logger.child({ component: "pool-files" });

type PoolFileTable = typeof poolClip | typeof poolCopy;
type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

interface Work {
  workspaceId: string;
  entryId: string;
  audioId: string;
}

export interface PoolFileKind<W extends Work> {
  /** For the log. */
  name: string;
  table: PoolFileTable;
  /** The stay that waits longest for one, or null. */
  next(): Promise<W | null>;
  /** Writes an MP3 to `output`. False: this track needs none. */
  write(work: W, output: string, signal: AbortSignal | undefined): Promise<boolean>;
  /** What must still be true of the stay when the file is ready, besides being in the pool. */
  stillFits?(work: W): SQL;
  /** The new row; `storageKey` is null when there is no file. */
  insert(tx: Transaction, work: W, storageKey: string | null): Promise<unknown>;
}

/**
 * Puts the file in place of the one before, unless the stay ended, changed or
 * lost its upload meanwhile. Gives the file nothing points to any more.
 */
async function save<W extends Work>(
  { table, stillFits, insert }: PoolFileKind<W>,
  work: W,
  storageKey: string | null,
): Promise<string | null> {
  const { workspaceId, entryId, audioId } = work;
  return db().transaction(async (tx) => {
    // The workspace first and then the upload, as a new upload does, so that
    // the two never wait for each other. The insert below needs both anyway.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("key share");
    const [upload] = await tx
      .select({ id: trackAudio.id })
      .from(trackAudio)
      .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.id, audioId)))
      .for("key share");
    const [stay] = await tx
      .select({ id: poolEntry.id })
      .from(poolEntry)
      .where(
        and(
          eq(poolEntry.workspaceId, workspaceId),
          eq(poolEntry.id, entryId),
          stillFits?.(work),
          isIn,
        ),
      )
      .for("no key update");
    if (!upload || !stay) return storageKey;
    const [old] = await tx
      .delete(table)
      .where(and(eq(table.workspaceId, workspaceId), eq(table.entryId, entryId)))
      .returning({ storageKey: table.storageKey });
    await insert(tx, work, storageKey);
    return old?.storageKey ?? null;
  });
}

/** A file that stays behind only costs its room, so it never stops the rest. */
async function deleteFiles(keys: readonly (string | null)[]): Promise<void> {
  for (const key of keys) {
    if (key === null) continue;
    try {
      await deleteUpload(key);
    } catch {
      log.warn("could not delete a file of the pool");
    }
  }
}

async function make<W extends Work>(
  kind: PoolFileKind<W>,
  work: W,
  signal: AbortSignal | undefined,
): Promise<"made" | "failed" | "unneeded" | "stopped"> {
  const key = newStorageKey(work.workspaceId, "mp3");
  const output = uploadPath(key);
  const partial = `${output}${ENCODING_SUFFIX}`;
  let unused: string | null;
  try {
    await mkdir(path.dirname(output), { recursive: true });
    if (!(await kind.write(work, partial, signal))) {
      await deleteFiles([await save(kind, work, null)]);
      return "unneeded";
    }
    if ((await stat(partial)).size === 0) throw new ProgramError("failed");
    await rename(partial, output);
    unused = await save(kind, work, key);
  } catch (error) {
    await rm(partial, { force: true });
    await rm(output, { force: true });
    if (signal?.aborted) return "stopped";
    const reason = error instanceof ProgramError ? error.reason : "error";
    log.warn("could not make a file for the pool", { kind: kind.name, reason });
    // Only the programs can say that this file cannot be made. Anything else,
    // such as a database that was away, is tried again at the next run.
    if (!(error instanceof ProgramError)) return "stopped";
    await deleteFiles([await save(kind, work, null)]);
    return "failed";
  }
  await deleteFiles([unused]);
  return "made";
}

/** Deletes the files of stays that are over, and of uploads that are gone. */
async function removeOld(table: PoolFileTable): Promise<number> {
  const rows = await db()
    .delete(table)
    .where(
      notExists(
        db()
          .select({ one: sql`1` })
          .from(poolEntry)
          .innerJoin(trackAudio, eq(trackAudio.trackId, poolEntry.trackId))
          .where(and(eq(poolEntry.id, table.entryId), eq(trackAudio.id, table.audioId), isIn)),
      ),
    )
    .returning({ storageKey: table.storageKey });
  await deleteFiles(rows.map(({ storageKey }) => storageKey));
  return rows.length;
}

export interface PoolFileResult {
  made: number;
  failed: number;
  removed: number;
}

/** Makes what is missing and deletes what is over, one after the other. `kind` is null without the programs. */
export async function tendPoolFiles<W extends Work>(
  table: PoolFileTable,
  kind: PoolFileKind<W> | null,
  { signal, budgetMs }: { signal?: AbortSignal; budgetMs: number },
): Promise<PoolFileResult> {
  const result = { made: 0, failed: 0, removed: await removeOld(table) };
  const endsAt = Date.now() + budgetMs;
  while (kind !== null && !signal?.aborted && Date.now() < endsAt) {
    const work = await kind.next();
    if (work === null) break;
    const outcome = await make(kind, work, signal);
    if (outcome === "stopped") break;
    if (outcome !== "unneeded") result[outcome] += 1;
  }
  return result;
}

export async function isMissing(file: string): Promise<boolean> {
  try {
    await stat(file);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * At worker start: gives everything that could not be made one more try, and
 * makes those again whose file is gone, as after a restored backup.
 */
export async function forgetFailedPoolFiles(): Promise<number> {
  let forgotten = 0;
  for (const table of [poolClip, poolCopy]) {
    const rows = await db()
      .select({ version: table.version, storageKey: table.storageKey })
      .from(table);
    const again: string[] = [];
    for (const { version, storageKey } of rows) {
      if (storageKey === null || (await isMissing(uploadPath(storageKey)))) again.push(version);
    }
    if (again.length > 0) await db().delete(table).where(inArray(table.version, again));
    forgotten += again.length;
  }
  return forgotten;
}
