import "server-only";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

/*
 * Files dropped on Find the leak, from the upload until the worker has
 * checked them. Each is named after its check, so a file no check needs can
 * be told apart from one that waits. The folder sits in the uploads volume,
 * which the web app and the worker share.
 */

const CHECK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface LeakFile {
  name: string;
  /** The check it belongs to, or null for a name no check has. */
  checkId: string | null;
  modifiedAt: Date;
}

export interface LeakFileStore {
  /** The path of check `id`'s file, made ready to be written. */
  create(id: string): Promise<string>;
  path(id: string): string;
  list(): Promise<LeakFile[]>;
  remove(name: string): Promise<void>;
}

export function createLeakFileStore(root: string): LeakFileStore {
  // Told to leave these paths alone, the build would otherwise take source
  // files for files this module needs.
  const dir = path.resolve(/* turbopackIgnore: true */ root);
  const pathOf = (id: string) => {
    if (!CHECK_ID.test(id)) throw new Error("invalid leak check id");
    return path.join(/* turbopackIgnore: true */ dir, id);
  };
  return {
    async create(id) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      return pathOf(id);
    },
    path: pathOf,
    async list() {
      const names = await readdir(dir).catch(() => []);
      const files = await Promise.all(
        names.map(async (name) => {
          const info = await stat(path.join(/* turbopackIgnore: true */ dir, name)).catch(
            () => null,
          );
          if (!info?.isFile()) return null;
          return { name, checkId: CHECK_ID.test(name) ? name : null, modifiedAt: info.mtime };
        }),
      );
      return files.filter((file) => file !== null);
    },
    async remove(name) {
      if (path.basename(name) !== name) throw new Error("invalid leak file name");
      await rm(path.join(/* turbopackIgnore: true */ dir, name), { force: true });
    },
  };
}

/** The server's own folder, next to the marked copies, on the same disk. */
export function leakFiles(): LeakFileStore {
  return createLeakFileStore(path.join(env().UPLOADS_DIR, ".marked", "leaks"));
}
