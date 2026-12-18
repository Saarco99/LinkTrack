import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { KEY_DIR_PREFIX } from "@/server/audio/marking-tool";
import { createMarkedCopyStore } from "@/server/storage/marked-copies";
import { cleanUpMarkedCopies } from "./marked-copies-clean-up";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "clean-up-test-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("removes day-old copies and key folders a crash left, and nothing else", async () => {
  const now = new Date("2027-01-12T12:00:00Z");
  const scratchDir = path.join(root, "tmp");
  const store = createMarkedCopyStore({ root: path.join(root, "copies") });
  const ago = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);
  const copy = async (markId: string, hours: number) => {
    const work = await store.newWorkFile();
    await writeFile(work, "audio");
    const name = store.copyName({ markId, source: "song", format: "wav" });
    await utimes(await store.keep(work, name), ago(hours), ago(hours));
    return name;
  };
  const folder = async (name: string, hours: number) => {
    const dir = path.join(scratchDir, name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "key"), "key 00");
    await utimes(dir, ago(hours), ago(hours));
  };
  await copy("11111111-1111-4111-8111-111111111111", 25);
  const recent = await copy("22222222-2222-4222-8222-222222222222", 23);
  await folder(`${KEY_DIR_PREFIX}old`, 2);
  await folder(`${KEY_DIR_PREFIX}new`, 0.5);
  await folder("someone-else", 99);

  await cleanUpMarkedCopies(now, { store, scratchDir });

  expect((await readdir(path.join(root, "copies"))).sort()).toEqual([recent, "work"]);
  expect((await readdir(scratchDir)).sort()).toEqual([`${KEY_DIR_PREFIX}new`, "someone-else"]);
});
