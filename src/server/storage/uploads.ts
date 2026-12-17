import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { env } from "@/lib/env";
import type { FilePart } from "@/server/domain/audio-tags";
import type { ByteRange } from "@/server/domain/listening/http";

/*
 * Uploaded files on the server's own disk (a Docker volume when self-hosted):
 * track audio and artist pictures.
 * Keys are `<workspace uuid>/<random uuid>.<ext>`: unguessable, and checked
 * against that shape before any file access, so a key can never reach
 * outside the uploads folder.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const STORAGE_KEY = new RegExp(`^${UUID}/${UUID}\\.(wav|mp3|webp|jpg)$`);
/** Enough for every format check in domain/audio and domain/artist-picture. */
const HEAD_BYTES = 12;

export type UploadExtension = "wav" | "mp3" | "webp" | "jpg";

export function newStorageKey(workspaceId: string, extension: UploadExtension): string {
  return `${workspaceId}/${randomUUID()}.${extension}`;
}

function filePath(key: string, root = env().UPLOADS_DIR): string {
  if (!STORAGE_KEY.test(key)) throw new Error("invalid storage key");
  return path.join(path.resolve(root), key);
}

export type WriteUploadResult =
  | { ok: true; key: string; sizeBytes: number }
  | { ok: false; error: "empty" | "too_large" | "refused" };

/**
 * Streams a request body to disk. `keyFor` sees the first bytes and names the
 * file, or refuses it (wrong format) before anything is written. The file
 * appears under its key only once it is complete.
 */
export async function writeUpload(
  body: ReadableStream<Uint8Array>,
  options: { maxBytes: number; keyFor: (head: Uint8Array) => string | null; root?: string },
): Promise<WriteUploadResult> {
  const reader = body.getReader();
  let held = new Uint8Array(0);
  let sizeBytes = 0;
  let key: string | null = null;
  let partPath: string | null = null;
  let file: FileHandle | null = null;

  const fail = async (error: "empty" | "too_large" | "refused"): Promise<WriteUploadResult> => {
    await reader.cancel().catch(() => undefined);
    await file?.close();
    if (partPath !== null) await rm(partPath, { force: true });
    return { ok: false, error };
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (!done) {
        sizeBytes += value.byteLength;
        if (sizeBytes > options.maxBytes) return await fail("too_large");
      }
      let chunk = done ? new Uint8Array(0) : value;
      if (key === null) {
        // Hold bytes back until there are enough to tell the format.
        held = Buffer.concat([held, chunk]);
        if (held.byteLength < HEAD_BYTES && !done) continue;
        if (held.byteLength === 0) return await fail("empty");
        key = options.keyFor(held.subarray(0, HEAD_BYTES));
        if (key === null) return await fail("refused");
        partPath = `${filePath(key, options.root)}.part`;
        await mkdir(path.dirname(partPath), { recursive: true });
        file = await open(partPath, "wx");
        chunk = held;
      }
      if (chunk.byteLength > 0) await file?.write(chunk);
      if (done) break;
    }
    await file?.close();
    file = null;
  } catch (error) {
    await fail("empty");
    throw error;
  }
  if (key === null || partPath === null) return { ok: false, error: "empty" };
  await rename(partPath, filePath(key, options.root));
  return { ok: true, key, sizeBytes };
}

export type OpenedUpload = {
  body: ReadableStream<Uint8Array>;
  sizeBytes: number;
  range: ByteRange | null;
};

/** A stored file, or the part of it a range asks for; null when it is missing. */
export async function openUpload(
  key: string,
  range: (size: number) => ByteRange | "unsatisfiable" | null,
  root?: string,
): Promise<OpenedUpload | "unsatisfiable" | null> {
  const file = filePath(key, root);
  let sizeBytes: number;
  try {
    sizeBytes = (await stat(file)).size;
  } catch {
    return null;
  }
  const wanted = range(sizeBytes);
  if (wanted === "unsatisfiable") return wanted;
  const stream = createReadStream(file, wanted ?? {});
  return {
    body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
    sizeBytes,
    range: wanted,
  };
}

/** The stored file's size, or null when it is missing. */
export async function uploadSize(key: string, root?: string): Promise<number | null> {
  try {
    return (await stat(filePath(key, root))).size;
  } catch {
    return null;
  }
}

/** Up to `length` bytes of a stored file from `offset`; fewer at its end. */
export async function readUploadBytes(
  key: string,
  offset: number,
  length: number,
  root?: string,
): Promise<Uint8Array> {
  const file = await open(filePath(key, root), "r");
  try {
    const buffer = new Uint8Array(length);
    const { bytesRead } = await file.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/**
 * Streams literal bytes and spans of a stored file one after the other, such
 * as a tag followed by the audio. Spans are read only when their turn comes.
 */
export function streamUploadParts(
  key: string,
  parts: readonly FilePart[],
  root?: string,
): ReadableStream<Uint8Array> {
  const file = filePath(key, root);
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

export async function deleteUpload(key: string, root?: string): Promise<void> {
  await rm(filePath(key, root), { force: true });
}
