import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetLaunchVideoCheck, launchVideoFile, openLaunchVideo } from "./launch-video";

let dir: string;
let file: string;

async function read(body: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(body).text();
}

beforeEach(async () => {
  forgetLaunchVideoCheck();
  dir = await mkdtemp(path.join(tmpdir(), "launch-video-"));
  file = path.join(dir, "launch.mp4");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("launchVideoFile", () => {
  it("is off without a path", async () => {
    expect(await launchVideoFile("")).toBeNull();
  });

  it("is off while the file is missing or empty", async () => {
    expect(await launchVideoFile(file)).toBeNull();
    forgetLaunchVideoCheck();
    await writeFile(file, "");
    expect(await launchVideoFile(file)).toBeNull();
  });

  it("finds the file, and trusts that answer for a minute", async () => {
    expect(await launchVideoFile(file, 0)).toBeNull();
    await writeFile(file, "0123456789");
    expect(await launchVideoFile(file, 59_000)).toBeNull();
    expect(await launchVideoFile(file, 60_000)).toMatchObject({ path: file });
  });

  it("looks again when the path changes", async () => {
    await writeFile(file, "0123456789");
    expect(await launchVideoFile(path.join(dir, "other.mp4"), 0)).toBeNull();
    expect(await launchVideoFile(file, 1)).toMatchObject({ path: file });
  });

  // Root reads any file, so this only means something for other users.
  it.skipIf(process.getuid?.() === 0)("is off while the file cannot be read", async () => {
    await writeFile(file, "0123456789");
    await chmod(file, 0o200);
    expect(await launchVideoFile(file)).toBeNull();
  });
});

describe("openLaunchVideo", () => {
  beforeEach(async () => {
    await writeFile(file, "0123456789");
  });

  it("serves the whole file without a range", async () => {
    const video = await openLaunchVideo(null, file);
    expect(video.kind).toBe("file");
    if (video.kind !== "file") return;
    expect(video.range).toBeNull();
    expect(video.sizeBytes).toBe(10);
    expect(await read(video.body)).toBe("0123456789");
  });

  it("serves the bytes a range asks for", async () => {
    const video = await openLaunchVideo("bytes=2-4", file);
    if (video.kind !== "file") throw new Error(video.kind);
    expect(video.range).toEqual({ start: 2, end: 4 });
    expect(await read(video.body)).toBe("234");
  });

  it("refuses a range past the end", async () => {
    expect(await openLaunchVideo("bytes=50-", file)).toEqual({
      kind: "unsatisfiable",
      sizeBytes: 10,
    });
  });

  it("says missing when there is no file", async () => {
    expect(await openLaunchVideo(null, path.join(dir, "none.mp4"))).toEqual({ kind: "missing" });
  });

  it("takes the size from the file it opens, even when it was swapped after the check", async () => {
    expect(await launchVideoFile(file)).not.toBeNull();
    await writeFile(file, "abc");
    const video = await openLaunchVideo("bytes=0-", file);
    if (video.kind !== "file") throw new Error(video.kind);
    expect(video.sizeBytes).toBe(3);
    expect(video.range).toEqual({ start: 0, end: 2 });
    expect(await read(video.body)).toBe("abc");
  });

  it("says missing when the file went away after the check", async () => {
    expect((await launchVideoFile(file)) !== null).toBe(true);
    await rm(file);
    expect(await openLaunchVideo(null, file)).toEqual({ kind: "missing" });
  });
});
