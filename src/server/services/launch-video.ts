import "server-only";
import { constants } from "node:fs";
import { access, open, stat, type FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";
import { env } from "@/lib/env";
import { resolveByteRange, type ByteRange } from "@/server/domain/listening/http";

/*
 * The launch video on the home page. It is not in the repository: the server
 * owner puts the file on the server and names it in LAUNCH_VIDEO_PATH. Without
 * it, the home page simply shows no video.
 */

type LaunchVideoFile = { path: string; modifiedMs: number };

/** How long a look at the disk is trusted. A file put in place shows up within this. */
const RECHECK_MS = 60_000;

type Checked = { path: string; file: LaunchVideoFile | null; checkedAt: number };
let checked: Checked | null = null;

/**
 * The video file, or null when none is set, or it is missing, empty or not
 * readable (the route could not serve it). The answer is kept for a minute,
 * so the home page does not look at the disk on every visit.
 */
export async function launchVideoFile(
  configured: string | undefined = env().LAUNCH_VIDEO_PATH,
  now: number = Date.now(),
): Promise<LaunchVideoFile | null> {
  if (!configured) return null;
  if (checked && checked.path === configured && now - checked.checkedAt < RECHECK_MS) {
    return checked.file;
  }
  let file: LaunchVideoFile | null = null;
  try {
    const info = await stat(configured);
    await access(configured, constants.R_OK);
    if (info.isFile() && info.size > 0) file = { path: configured, modifiedMs: info.mtimeMs };
  } catch {
    file = null;
  }
  checked = { path: configured, file, checkedAt: now };
  return file;
}

/** For tests: forget the last look at the disk. */
export function forgetLaunchVideoCheck(): void {
  checked = null;
}

type LaunchVideoResponse =
  | { kind: "missing" }
  | { kind: "unsatisfiable"; sizeBytes: number }
  | {
      kind: "file";
      body: ReadableStream<Uint8Array>;
      sizeBytes: number;
      range: ByteRange | null;
      modifiedAt: Date;
    };

/**
 * The whole video, or the one byte range a browser asks for when it seeks.
 * Size and date come from the opened file itself, so a file swapped since the
 * last check is never described with the old one's size.
 */
export async function openLaunchVideo(
  rangeHeader: string | null,
  configured?: string,
): Promise<LaunchVideoResponse> {
  const file = await launchVideoFile(configured);
  if (!file) return { kind: "missing" };
  let handle: FileHandle;
  try {
    handle = await open(file.path, "r");
  } catch {
    // Removed or made unreadable since the last check: look again next time.
    forgetLaunchVideoCheck();
    return { kind: "missing" };
  }
  let sizeBytes: number;
  let modifiedAt: Date;
  try {
    const info = await handle.stat();
    sizeBytes = info.size;
    modifiedAt = info.mtime;
  } catch {
    await handle.close();
    forgetLaunchVideoCheck();
    return { kind: "missing" };
  }
  const range = resolveByteRange(rangeHeader, sizeBytes);
  if (range === "unsatisfiable") {
    await handle.close();
    return { kind: "unsatisfiable", sizeBytes };
  }
  // The stream closes the handle when it ends or is cancelled.
  const stream = handle.createReadStream(range ?? {});
  return {
    kind: "file",
    body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
    sizeBytes,
    range,
    modifiedAt,
  };
}
