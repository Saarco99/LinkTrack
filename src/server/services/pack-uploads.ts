import "server-only";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { FlacPacker } from "@/server/audio/flac-packer";
import { ProgramError } from "@/server/audio/programs";
import {
  forgetPacked,
  listPackedOriginals,
  markOriginalRemoved,
  markPackFailed,
  nextPackWork,
  savePacked,
  type PackWork,
} from "@/server/repositories/packed-uploads";
import { fileDigest, fileSize } from "@/server/storage/files";
import { markedCopies, type MarkedCopyStore } from "@/server/storage/marked-copies";
import { packedKeyOf, uploadPath } from "@/server/storage/uploads";

/*
 * The worker keeps an uploaded WAV or AIFF as FLAC (issue #147). The upload
 * goes only after the FLAC was unpacked again and gave the same bytes, and a
 * day later, so that nothing still reading it is cut off.
 */

const log = logger.child({ component: "pack-uploads" });

/** A page opened before the stream copy was there may still play the upload. */
const PACK_AFTER_MS = 24 * 60 * 60 * 1000;
/**
 * Longer than anything takes to read the upload: a download, and a backup that
 * saved the database before the FLAC was made and copies the files after it.
 */
const REMOVE_AFTER_MS = 24 * 60 * 60 * 1000;
/** Short, so that the stream copy of a new upload never waits long. */
const RUN_BUDGET_MS = 40_000;
/** Left free for the database and uploads, which share the disk. */
const RESERVE_BYTES = 1024 ** 3;

export interface PackDeps {
  /** Null on a server without the flac program. */
  packer: FlacPacker | null;
  now?: () => Date;
  budgetMs?: number;
  signal?: AbortSignal;
  /** Bytes the disk has free; tests set it. */
  freeBytes?: () => Promise<number>;
}

type Outcome = "packed" | "kept" | "gone" | "stopped" | "no_room";

async function diskFree(): Promise<number> {
  const root = path.resolve(env().UPLOADS_DIR);
  await mkdir(root, { recursive: true });
  const disk = await statfs(root);
  return disk.bavail * disk.bsize;
}

/** Packs one upload into `packed` and proves that the same file comes back out. */
async function packAndCompare(
  packer: FlacPacker,
  files: { original: string; packed: string; unpacked: string },
  signal: AbortSignal | undefined,
): Promise<number> {
  const { original, packed, unpacked } = files;
  await packer.pack({ input: original, output: packed, signal });
  const [before, after] = await Promise.all([fileSize(original), fileSize(packed)]);
  if (!before || !after || after >= before) throw new ProgramError("failed");
  await packer.unpack({ input: packed, output: unpacked, signal });
  if ((await fileDigest(original)) !== (await fileDigest(unpacked))) {
    throw new ProgramError("failed");
  }
  return after;
}

async function packOne(
  work: PackWork,
  packer: FlacPacker,
  store: MarkedCopyStore,
  deps: PackDeps,
): Promise<Outcome> {
  const { workspaceId, audioId, storageKey } = work;
  const key = packedKeyOf(storageKey);
  if (key === null) throw new Error("only a WAV or AIFF is packed");
  // The FLAC and what comes back out of it are both on the disk for a moment.
  if ((await (deps.freeBytes ?? diskFree)()) < 2 * work.sizeBytes + RESERVE_BYTES) return "no_room";
  const packed = await store.newWorkFile();
  const unpacked = await store.newWorkFile();
  const output = uploadPath(key);
  const now = deps.now?.() ?? new Date();
  try {
    const packedSizeBytes = await packAndCompare(
      packer,
      { original: uploadPath(storageKey), packed, unpacked },
      deps.signal,
    );
    await rename(packed, output);
    if (await savePacked(workspaceId, audioId, { packedSizeBytes, packedAt: now })) return "packed";
    // Removed or replaced meanwhile: nothing points to it.
    await rm(output, { force: true });
    return "gone";
  } catch (error) {
    if (deps.signal?.aborted) return "stopped";
    // Not a fault: some files cannot be kept as FLAC, and stay as they are.
    log.info("an upload stays as it is", {
      reason: error instanceof ProgramError ? error.reason : "error",
    });
    await markPackFailed(workspaceId, audioId, now);
    return "kept";
  } finally {
    await store.discard(packed);
    await store.discard(unpacked);
  }
}

/** Deletes uploads whose FLAC has been in use for a while, once it is surely there. */
async function removeOriginals(now: Date): Promise<number> {
  let removed = 0;
  for (const row of await listPackedOriginals(new Date(now.getTime() - REMOVE_AFTER_MS))) {
    const key = packedKeyOf(row.storageKey);
    const size = key === null ? null : await fileSize(uploadPath(key));
    if (size !== row.packedSizeBytes) {
      log.error("a packed upload is not as it was saved, so the original stays");
      await forgetPacked(row.workspaceId, row.audioId);
      continue;
    }
    await rm(uploadPath(row.storageKey), { force: true });
    await markOriginalRemoved(row.workspaceId, row.audioId, now);
    removed += 1;
  }
  return removed;
}

export interface PackResult {
  packed: number;
  /** Files that FLAC cannot hold, or not in less room. */
  kept: number;
  removed: number;
}

/** Packs what is ready, one file at a time, until done or out of time. */
export async function packUploads(deps: PackDeps): Promise<PackResult> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now().getTime();
  const budgetMs = deps.budgetMs ?? RUN_BUDGET_MS;
  const result: PackResult = { packed: 0, kept: 0, removed: await removeOriginals(now()) };
  if (deps.packer === null) return result;
  const store = markedCopies();
  while (!deps.signal?.aborted && now().getTime() - startedAt < budgetMs) {
    const work = await nextPackWork(new Date(now().getTime() - PACK_AFTER_MS));
    if (work === null) break;
    const outcome = await packOne(work, deps.packer, store, deps);
    if (outcome === "packed") result.packed += 1;
    if (outcome === "kept") result.kept += 1;
    if (outcome === "stopped" || outcome === "no_room") break;
  }
  return result;
}
