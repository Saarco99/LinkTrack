import { mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMarkedCopyStore, type MarkedCopyStore } from "./marked-copies";

const HOUR = 60 * 60 * 1000;

let root: string;
let store: MarkedCopyStore;
const now = () => new Date();

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "linktrack-copies-test-"));
  store = createMarkedCopyStore({ root, maxBytes: 100, reserveBytes: 0 });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const name = (source = "a") => store.copyName({ markId: randomUUID(), source, format: "wav" });

async function addCopy(copyName: string, size: number, usedAt = new Date()) {
  const work = await store.newWorkFile();
  await writeFile(work, Buffer.alloc(size));
  const file = await store.keep(work, copyName);
  await utimes(file, usedAt, usedAt);
  return file;
}

describe("copyName", () => {
  it("is the same for the same mark and file, and different when either changes", () => {
    const markId = randomUUID();
    const first = store.copyName({ markId, source: "upload-1", format: "wav" });
    expect(store.copyName({ markId, source: "upload-1", format: "wav" })).toBe(first);
    expect(store.copyName({ markId, source: "upload-2", format: "wav" })).not.toBe(first);
    expect(store.copyName({ markId, source: "upload-1", format: "mp3" })).not.toBe(first);
  });
});

describe("find", () => {
  it("finds a kept copy and remembers that it was used", async () => {
    const copy = name();
    expect(await store.find(copy)).toBeNull();
    const used = new Date(Date.now() - 23 * HOUR);
    const file = await addCopy(copy, 10, used);
    expect(await store.find(copy)).toBe(file);
    expect((await stat(file)).mtimeMs).toBeGreaterThan(Date.now() - HOUR);
  });

  it("refuses a name that is not one of its own", async () => {
    await expect(store.find("../../etc/passwd")).rejects.toThrow();
  });
});

describe("cleanUp", () => {
  it("deletes copies unused for a day and work files left by a crash", async () => {
    const old = await addCopy(name(), 10, new Date(Date.now() - 25 * HOUR));
    const fresh = await addCopy(name(), 10, new Date(Date.now() - 23 * HOUR));
    const abandoned = await store.newWorkFile();
    await writeFile(abandoned, "left behind");
    const long = new Date(Date.now() - 2 * HOUR);
    await utimes(abandoned, long, long);
    const inUse = await store.newWorkFile();
    await writeFile(inUse, "being written");

    expect(await store.cleanUp(now())).toBe(2);
    await expect(stat(old)).rejects.toThrow();
    await expect(stat(abandoned)).rejects.toThrow();
    await stat(fresh);
    await stat(inUse);
  });

  it("has nothing to do before the first copy", async () => {
    await rm(root, { recursive: true });
    expect(await store.cleanUp(now())).toBe(0);
  });
});

describe("makeRoom", () => {
  it("drops the copies unused for longest until the new one fits", async () => {
    const oldest = await addCopy(name(), 40, new Date(Date.now() - 5 * HOUR));
    const newer = await addCopy(name(), 40, new Date(Date.now() - HOUR));
    expect(await store.makeRoom(40, now())).toBe(true);
    await expect(stat(oldest)).rejects.toThrow();
    await stat(newer);
  });

  it("never drops a copy someone may be downloading", async () => {
    const recent = await addCopy(name(), 90);
    expect(await store.makeRoom(40, now())).toBe(true);
    await stat(recent);
  });

  it("says no when the disk itself is too full", async () => {
    const full = createMarkedCopyStore({
      root,
      maxBytes: 100,
      reserveBytes: Number.MAX_SAFE_INTEGER,
    });
    expect(await full.makeRoom(1, now())).toBe(false);
  });
});

it("keeps work files and copies readable by this user only", async () => {
  await addCopy(name(), 1);
  expect((await stat(root)).mode & 0o077).toBe(0);
  expect((await readdir(root)).length).toBeGreaterThan(0);
});
