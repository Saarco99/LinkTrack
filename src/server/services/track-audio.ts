import "server-only";
import { logger } from "@/lib/logger";
import {
  AUDIO_CONTENT_TYPES,
  audioLimits,
  sniffAudioFormat,
  type AudioFormat,
} from "@/server/domain/audio";
import { resolveByteRange } from "@/server/domain/listening/http";
import {
  deleteTrackAudio,
  replaceTrackAudio,
  trackExists,
  type StoredTrackAudio,
} from "@/server/repositories/track-audio";
import { deleteUpload, newStorageKey, openUpload, writeUpload } from "@/server/storage/uploads";

const log = logger.child({ component: "track-audio" });

export type UploadError = "not_found" | "empty" | "too_large" | "not_audio";
export type UploadResult = { ok: true; id: string } | { ok: false; error: UploadError };

/** A display name only; the stored file is named by a random key. */
export function cleanFileName(name: string | null): string {
  const clean = (name ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\\/:*?"<>|]/gu, "")
    .trim()
    .slice(0, 200);
  return clean === "" ? "audio" : clean;
}

async function removeQuietly(key: string): Promise<void> {
  try {
    await deleteUpload(key);
  } catch (error) {
    log.warn("could not delete an uploaded file", { error });
  }
}

export async function uploadTrackAudio(
  workspaceId: string,
  trackId: string,
  input: { fileName: string | null; body: ReadableStream<Uint8Array> | null },
): Promise<UploadResult> {
  if (!(await trackExists(workspaceId, trackId))) return { ok: false, error: "not_found" };
  if (input.body === null) return { ok: false, error: "empty" };

  const sniffed: { format: AudioFormat | null } = { format: null };
  const written = await writeUpload(input.body, {
    maxBytes: audioLimits.maxBytes,
    keyFor: (head) => {
      sniffed.format = sniffAudioFormat(head);
      return sniffed.format === null ? null : newStorageKey(workspaceId, sniffed.format);
    },
  });
  if (!written.ok || sniffed.format === null) {
    const error = written.ok ? "not_audio" : written.error;
    return { ok: false, error: error === "refused" ? "not_audio" : error };
  }
  const contentType = AUDIO_CONTENT_TYPES[sniffed.format];

  let saved: Awaited<ReturnType<typeof replaceTrackAudio>>;
  try {
    saved = await replaceTrackAudio(workspaceId, trackId, {
      storageKey: written.key,
      originalName: cleanFileName(input.fileName),
      contentType,
      sizeBytes: written.sizeBytes,
    });
  } catch (error) {
    await removeQuietly(written.key);
    throw error;
  }
  if (saved === null) {
    await removeQuietly(written.key);
    return { ok: false, error: "not_found" };
  }
  if (saved.replacedKey !== null) await removeQuietly(saved.replacedKey);
  return { ok: true, id: saved.id };
}

export async function removeTrackAudio(workspaceId: string, trackId: string): Promise<boolean> {
  const key = await deleteTrackAudio(workspaceId, trackId);
  if (key === null) return false;
  await removeQuietly(key);
  return true;
}

/**
 * The file as a ranged HTTP response, for the artist's own player and for
 * listening pages. Never cached: access can be revoked at any time.
 */
export async function audioResponse(
  audio: Pick<StoredTrackAudio, "storageKey" | "contentType">,
  rangeHeader: string | null,
): Promise<Response> {
  const opened = await openUpload(audio.storageKey, (size) => resolveByteRange(rangeHeader, size));
  const base = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (opened === null) {
    log.warn("an uploaded file is missing from storage");
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (opened === "unsatisfiable") {
    return new Response(null, { status: 416, headers: base });
  }
  const { range, sizeBytes } = opened;
  const headers = new Headers({
    ...base,
    "Content-Type": audio.contentType,
    "Content-Disposition": "inline",
    "Content-Length": String(range ? range.end - range.start + 1 : sizeBytes),
  });
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${sizeBytes}`);
  return new Response(opened.body, { status: range ? 206 : 200, headers });
}
