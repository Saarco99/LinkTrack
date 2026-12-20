import "server-only";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import type { FilePart } from "@/server/domain/audio-tags";

/*
 * Reading files by path, for downloads that come from an upload or from a
 * marked copy. The callers own the paths; none ever comes from a request.
 */

/** The file's size, or null when it is missing. */
export async function fileSize(file: string): Promise<number | null> {
  try {
    return (await stat(file)).size;
  } catch {
    return null;
  }
}

/** The SHA-256 of what a file holds, as hex. */
export async function fileDigest(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

/** Up to `length` bytes from `offset`; fewer at the end of the file. */
export async function readFileBytes(
  file: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const handle = await open(file, "r");
  try {
    const buffer = new Uint8Array(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Streams literal bytes and spans of a file one after the other, such as a
 * tag followed by the audio. Spans are read only when their turn comes.
 */
export function streamFileParts(
  file: string,
  parts: readonly FilePart[],
): ReadableStream<Uint8Array> {
  async function* chunks(): AsyncGenerator<Uint8Array> {
    for (const part of parts) {
      if (part.kind === "bytes") {
        if (part.data.byteLength > 0) yield part.data;
      } else if (part.end > part.start) {
        for await (const chunk of createReadStream(file, {
          start: part.start,
          end: part.end - 1,
        })) {
          yield chunk as Uint8Array;
        }
      }
    }
  }
  return Readable.toWeb(Readable.from(chunks())) as unknown as ReadableStream<Uint8Array>;
}

export type SaveResult =
  { ok: true; sizeBytes: number } | { ok: false; error: "empty" | "too_large" };

/**
 * Writes a whole stream to a new file that only this user can read. Nothing
 * is left behind when the stream is empty, breaks, or goes past `maxBytes`.
 */
export async function saveStream(
  body: ReadableStream<Uint8Array>,
  file: string,
  maxBytes: number,
): Promise<SaveResult> {
  const handle = await open(file, "wx", 0o600);
  let sizeBytes = 0;
  let done = false;
  try {
    for await (const chunk of body) {
      sizeBytes += chunk.byteLength;
      if (sizeBytes > maxBytes) return { ok: false, error: "too_large" };
      await handle.write(chunk);
    }
    done = sizeBytes > 0;
    return done ? { ok: true, sizeBytes } : { ok: false, error: "empty" };
  } finally {
    await handle.close();
    if (!done) await rm(file, { force: true });
  }
}
