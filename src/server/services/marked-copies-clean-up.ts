import "server-only";
import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { KEY_DIR_PREFIX } from "@/server/audio/marking-tool";
import { markedCopies, type MarkedCopyStore } from "@/server/storage/marked-copies";

const log = logger.child({ component: "marked-copies" });

const EVERY_MS = 60 * 60 * 1000;
/** Longer than any marking program may run. */
const KEY_DIR_MAX_AGE_MS = 60 * 60 * 1000;

/** Key folders a crash left behind; a normal run removes its own. */
async function removeOldKeyFolders(dir: string, now: Date): Promise<number> {
  const names = (await readdir(dir).catch(() => [])).filter((name) =>
    name.startsWith(KEY_DIR_PREFIX),
  );
  let removed = 0;
  for (const name of names) {
    const folder = path.join(dir, name);
    const info = await stat(folder).catch(() => null);
    if (!info || now.getTime() - info.mtimeMs <= KEY_DIR_MAX_AGE_MS) continue;
    await rm(folder, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/** Deletes marked copies, work files and key folders that are out of date. */
export async function cleanUpMarkedCopies(
  now: Date = new Date(),
  options: { store?: MarkedCopyStore; scratchDir?: string } = {},
): Promise<void> {
  const deleted =
    (await (options.store ?? markedCopies()).cleanUp(now)) +
    (await removeOldKeyFolders(options.scratchDir ?? tmpdir(), now));
  if (deleted > 0) log.info("old marked copies deleted", { deleted });
}

/** Cleans up now and then every hour, for as long as the server runs. */
export function startMarkedCopyCleanUp(): void {
  processState("marked-copies-clean-up", () => {
    const run = () =>
      void cleanUpMarkedCopies().catch((error: unknown) => {
        log.warn("could not clean up marked copies", { error });
      });
    run();
    // Never keeps a stopping server alive.
    return setInterval(run, EVERY_MS).unref();
  });
}
