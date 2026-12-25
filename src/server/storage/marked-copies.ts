import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, statfs, utimes } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import type { MarkedFormat } from "@/server/domain/leaks/marking";

/*
 * Marked copies of tracks, one per recipient and file, and the work files of
 * the marking programs. Uploads kept as FLAC are unpacked here too, for a
 * download. Everything here can be made again: a copy is kept only so that a
 * resumed download gets the bytes it started with, and the same input, key and
 * mark always give the same file.
 */

/** A copy is deleted once nobody asked for it for this long. */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** Longer than any program may run, so an older work file belongs to a crash. */
const WORK_FILE_MAX_AGE_MS = 60 * 60 * 1000;
/** A copy used this recently may still be streaming to someone. */
const IN_USE_MS = 10 * 60 * 1000;
/** About twenty 100 MB WAVs: a campaign to many people must not fill the disk. */
const MAX_BYTES = 2 * 1024 ** 3;
/** Left free for the database and uploads, which share the disk. */
const RESERVE_BYTES = 500 * 1024 ** 2;

const COPY_NAME = /^[0-9a-f-]{36}-[0-9a-f]{32}\.(wav|mp3|aiff)$/;
const WORK_DIR = "work";

export interface MarkedCopyStore {
  copyName(of: { markId: string; source: string; format: MarkedFormat | "aiff" }): string;
  /** The finished copy's path, or null. Finding it keeps it for another day. */
  find(copyName: string): Promise<string | null>;
  /** A path for a file being made, on the same disk as the copies. */
  newWorkFile(): Promise<string>;
  /** Turns a finished work file into the copy, in one step. */
  keep(workFile: string, copyName: string): Promise<string>;
  discard(workFile: string): Promise<void>;
  /** Frees space for a new copy; false when the disk is too full for it. */
  makeRoom(bytes: number, now: Date): Promise<boolean>;
  /** Deletes what is out of date and returns how many files that was. */
  cleanUp(now: Date): Promise<number>;
}

interface StoredFile {
  file: string;
  size: number;
  usedAt: number;
}

async function filesIn(dir: string): Promise<StoredFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files = await Promise.all(
    names.map(async (name) => {
      const file = path.join(dir, name);
      const info = await stat(file).catch(() => null);
      return info?.isFile() ? { file, size: info.size, usedAt: info.mtimeMs } : null;
    }),
  );
  return files.filter((file) => file !== null);
}

export function createMarkedCopyStore(options: {
  root: string;
  maxBytes?: number;
  reserveBytes?: number;
}): MarkedCopyStore {
  // Told to leave these paths alone, the build would otherwise take every
  // source file with "work" in its name for a file this module needs.
  const root = path.resolve(/* turbopackIgnore: true */ options.root);
  const workDir = path.join(/* turbopackIgnore: true */ root, WORK_DIR);
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const reserveBytes = options.reserveBytes ?? RESERVE_BYTES;

  const copyPath = (copyName: string) => {
    if (!COPY_NAME.test(copyName)) throw new Error("invalid marked copy name");
    return path.join(root, copyName);
  };

  return {
    copyName: ({ markId, source, format }) => {
      const sourceHash = createHash("sha256").update(source).digest("hex").slice(0, 32);
      return `${markId}-${sourceHash}.${format}`;
    },

    async find(copyName) {
      const file = copyPath(copyName);
      const now = new Date();
      try {
        await utimes(file, now, now);
        return file;
      } catch {
        return null;
      }
    },

    async newWorkFile() {
      await mkdir(workDir, { recursive: true, mode: 0o700 });
      return path.join(/* turbopackIgnore: true */ workDir, randomUUID());
    },

    async keep(workFile, copyName) {
      const file = copyPath(copyName);
      await rename(workFile, file);
      return file;
    },

    discard: (workFile) => rm(workFile, { force: true }),

    async makeRoom(bytes, now) {
      const copies = await filesIn(root);
      let used = copies.reduce((sum, copy) => sum + copy.size, 0);
      const droppable = copies
        .filter((copy) => now.getTime() - copy.usedAt > IN_USE_MS)
        .sort((a, b) => a.usedAt - b.usedAt);
      for (;;) {
        await mkdir(root, { recursive: true, mode: 0o700 });
        const disk = await statfs(root);
        const fitsDisk = disk.bavail * disk.bsize - bytes >= reserveBytes;
        if (fitsDisk && used + bytes <= maxBytes) return true;
        const oldest = droppable.shift();
        // Copies in use may go past the cap for a moment; the disk decides then.
        if (!oldest) return fitsDisk;
        await rm(oldest.file, { force: true });
        used -= oldest.size;
      }
    },

    async cleanUp(now) {
      const [copies, work] = await Promise.all([filesIn(root), filesIn(workDir)]);
      const age = (file: StoredFile) => now.getTime() - file.usedAt;
      const outdated = [
        ...copies.filter((file) => age(file) > KEEP_MS),
        ...work.filter((file) => age(file) > WORK_FILE_MAX_AGE_MS),
      ];
      await Promise.all(outdated.map(({ file }) => rm(file, { force: true })));
      return outdated.length;
    },
  };
}

/** The server's own store, inside the uploads folder so it is on the same disk. */
export function markedCopies(): MarkedCopyStore {
  return createMarkedCopyStore({ root: path.join(env().UPLOADS_DIR, ".marked") });
}
