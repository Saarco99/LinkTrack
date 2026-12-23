import "server-only";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { env } from "@/lib/env";
import { resolveByteRange, type ByteRange } from "@/server/domain/listening/http";

/*
 * The launch video on the home page. It is not in the repository: the server
 * owner puts the file on the server and names it in LAUNCH_VIDEO_PATH. Without
 * it, the home page simply shows no video.
 */

export type LaunchVideoFile = { path: string; sizeBytes: number; modifiedAt: Date };

/** How long a look at the disk is trusted. A file put in place shows up within this. */
const RECHECK_MS = 60_000;

type Checked = { path: string; file: LaunchVideoFile | null; checkedAt: number };
let checked: Checked | null = null;

/**
 * The video file, or null when none is set or it is missing. The answer is
 * kept for a minute, so the home page does not stat the disk on every visit.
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
    if (info.isFile() && info.size > 0) {
      file = { path: configured, sizeBytes: info.size, modifiedAt: info.mtime };
    }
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

export type LaunchVideoResponse =
  | { kind: "missing" }
  | { kind: "unsatisfiable"; sizeBytes: number }
  | {
      kind: "file";
      body: ReadableStream<Uint8Array>;
      sizeBytes: number;
      range: ByteRange | null;
      modifiedAt: Date;
    };

/** The whole video, or the one byte range a browser asks for when it seeks. */
export async function openLaunchVideo(
  rangeHeader: string | null,
  configured?: string,
): Promise<LaunchVideoResponse> {
  const file = await launchVideoFile(configured);
  if (!file) return { kind: "missing" };
  const range = resolveByteRange(rangeHeader, file.sizeBytes);
  if (range === "unsatisfiable") return { kind: "unsatisfiable", sizeBytes: file.sizeBytes };
  let stream: ReturnType<typeof createReadStream>;
  try {
    stream = createReadStream(file.path, range ?? {});
    await new Promise<void>((resolve, reject) => {
      stream.once("open", () => resolve());
      stream.once("error", reject);
    });
  } catch {
    // Removed since the last check: look again next time.
    forgetLaunchVideoCheck();
    return { kind: "missing" };
  }
  return {
    kind: "file",
    body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
    sizeBytes: file.sizeBytes,
    range,
    modifiedAt: file.modifiedAt,
  };
}
