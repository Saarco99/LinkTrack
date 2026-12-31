import "server-only";
import { logger } from "@/lib/logger";
import {
  AUDIO_CONTENT_TYPES,
  audioLimits,
  sniffAudioFormat,
  type AudioFormat,
} from "@/server/domain/audio";
import {
  downloadFileName,
  id3v2Tag,
  leadingId3Size,
  partsSize,
  readRiffChunks,
  sliceParts,
  taggedMp3Parts,
  taggedWavParts,
  type AudioTagFields,
  type FilePart,
} from "@/server/domain/audio-tags";
import {
  attachmentDisposition,
  resolveByteRange,
  type ByteRange,
} from "@/server/domain/listening/http";
import { uploadRoom } from "@/server/domain/storage-limit";
import { streamSources } from "@/server/domain/stream-copy";
import { checkUpload, type UploadProblem } from "@/server/domain/upload-check";
import type { RemoveAudioResult } from "@/server/repositories/audio-removal";
import { workspacesWithSameMailbox } from "@/server/repositories/same-mailbox";
import { isSampleTrack } from "@/server/repositories/sample-data";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import {
  deleteTrackAudio,
  getTrackAudio,
  replaceTrackAudio,
  trackExists,
  type StoredStreamFile,
  type StoredTrackAudio,
} from "@/server/repositories/track-audio";
import {
  deleteUpload,
  newStorageKey,
  openUpload,
  packedKeyOf,
  uploadPath,
  writeUpload,
} from "@/server/storage/uploads";
import { fileSize, readFileBytes, streamFileParts } from "@/server/storage/files";
import { effectivePlan, planCatalog, planStorageLimit } from "./plans";

const log = logger.child({ component: "track-audio" });

export type UploadError =
  "not_found" | "empty" | "too_large" | "not_audio" | "storage_full" | UploadProblem;
export type UploadResult = { ok: true; id: string } | { ok: false; error: UploadError };

export interface StorageUsage {
  /** Everything that counts towards the limit, `elsewhereBytes` included. */
  usedBytes: number;
  /** The part in this person's other Basic accounts. */
  elsewhereBytes: number;
  /** Null when there is no limit. */
  limitBytes: number | null;
}

/**
 * How many bytes the workspace's plan lets it store, or null for no limit.
 * Going over it only refuses new uploads: nothing stored is deleted, and it
 * keeps playing and downloading.
 */
export async function workspaceStorageLimit(
  workspaceId: string,
  now?: Date,
  billing?: boolean,
): Promise<number | null> {
  const [plan, catalog] = await Promise.all([
    effectivePlan(workspaceId, now, billing),
    planCatalog(billing),
  ]);
  return planStorageLimit(plan, catalog);
}

/**
 * Basic is one free allowance per person, not per account: accounts with the
 * same mailbox share it, so a second one gives no extra room. Nobody is
 * refused an account or loses a file, and a paid or given plan stands alone.
 */
async function basicBytesElsewhere(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<number> {
  if ((await effectivePlan(workspaceId, now, plansOn)) !== "basic") return 0;
  const others = await workspacesWithSameMailbox(workspaceId);
  const bytes = await Promise.all(
    others.map(async (other) =>
      (await effectivePlan(other, now, plansOn)) === "basic" ? workspaceUploadBytes(other) : 0,
    ),
  );
  return bytes.reduce((total, part) => total + part, 0);
}

export async function storageUsage(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<StorageUsage> {
  const [own, elsewhereBytes, limitBytes] = await Promise.all([
    workspaceUploadBytes(workspaceId),
    basicBytesElsewhere(workspaceId, now, plansOn),
    workspaceStorageLimit(workspaceId, now, plansOn),
  ]);
  return { usedBytes: own + elsewhereBytes, elsewhereBytes, limitBytes };
}

/** What this workspace itself may still store, next to the person's other accounts. */
export async function workspaceUploadLimit(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<number | null> {
  const { limitBytes, elsewhereBytes } = await storageUsage(workspaceId, now, plansOn);
  return limitBytes === null ? null : Math.max(0, limitBytes - elsewhereBytes);
}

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
  storageLimit?: number | null,
): Promise<UploadResult> {
  if (!(await trackExists(workspaceId, trackId))) return { ok: false, error: "not_found" };
  // The sample track has no audio on purpose: a file there would outlive it in storage.
  if (await isSampleTrack(workspaceId, trackId)) return { ok: false, error: "not_found" };
  if (input.body === null) return { ok: false, error: "empty" };

  const limitBytes =
    storageLimit === undefined ? await workspaceUploadLimit(workspaceId) : storageLimit;
  const room = uploadRoom({
    limitBytes,
    usedBytes: await workspaceUploadBytes(workspaceId),
    replacingBytes: (await getTrackAudio(workspaceId, trackId))?.sizeBytes ?? 0,
    perFileMaxBytes: audioLimits.maxBytes,
  });
  if (room.full) return { ok: false, error: "storage_full" };

  const sniffed: { format: AudioFormat | null } = { format: null };
  const written = await writeUpload(input.body, {
    maxBytes: room.maxBytes,
    keyFor: (head) => {
      sniffed.format = sniffAudioFormat(head);
      return sniffed.format === null ? null : newStorageKey(workspaceId, sniffed.format);
    },
  });
  if (!written.ok || sniffed.format === null) {
    const error = written.ok ? "not_audio" : written.error;
    if (error === "too_large" && room.limitedByStorage) return { ok: false, error: "storage_full" };
    return { ok: false, error: error === "refused" ? "not_audio" : error };
  }

  let saved: Awaited<ReturnType<typeof replaceTrackAudio>>;
  try {
    const file = uploadPath(written.key);
    const check = await checkUpload(sniffed.format, written.sizeBytes, (offset, length) =>
      readFileBytes(file, offset, length),
    );
    if (!check.ok) {
      await removeQuietly(written.key);
      return { ok: false, error: check.problem };
    }
    saved = await replaceTrackAudio(
      workspaceId,
      trackId,
      {
        storageKey: written.key,
        originalName: cleanFileName(input.fileName),
        contentType: AUDIO_CONTENT_TYPES[check.format],
        sizeBytes: written.sizeBytes,
      },
      limitBytes,
    );
  } catch (error) {
    await removeQuietly(written.key);
    throw error;
  }
  if (saved === null || saved === "storage_full") {
    await removeQuietly(written.key);
    return { ok: false, error: saved === null ? "not_found" : "storage_full" };
  }
  for (const key of saved.replacedKeys) await removeQuietly(key);
  return { ok: true, id: saved.id };
}

/**
 * Removes the upload together with its stream copy. When it is the last thing
 * to play and messages wait, it stays until the artist agreed to that many
 * people getting nothing (`agreedPeople`).
 */
export async function removeTrackAudio(
  workspaceId: string,
  trackId: string,
  agreedPeople = 0,
): Promise<RemoveAudioResult> {
  const result = await deleteTrackAudio(workspaceId, trackId, agreedPeople);
  if (!result.ok) return result;
  for (const key of result.removed) await removeQuietly(key);
  return { ok: true };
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
  if (opened === null) {
    log.warn("an uploaded file is missing from storage");
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (opened === "unsatisfiable") return unsatisfiable();
  return soundResponse(opened.body, audio.contentType, opened);
}

const SOUND_HEADERS = {
  "Accept-Ranges": "bytes",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const unsatisfiable = () => new Response(null, { status: 416, headers: SOUND_HEADERS });

function soundResponse(
  body: BodyInit,
  contentType: string,
  { range, sizeBytes }: { range: ByteRange | null; sizeBytes: number },
): Response {
  const headers = new Headers({
    ...SOUND_HEADERS,
    "Content-Type": contentType,
    "Content-Disposition": "inline",
    "Content-Length": String(range ? range.end - range.start + 1 : sizeBytes),
  });
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${sizeBytes}`);
  return new Response(body, { status: range ? 206 : 200, headers });
}

/** A part of a stored file, as if it were a file of its own. */
export function filePartResponse(
  file: string,
  { start, end }: { start: number; end: number },
  contentType: string,
  rangeHeader: string | null,
): Response {
  const parts: FilePart[] = [{ kind: "file", start, end }];
  const sizeBytes = partsSize(parts);
  const range = resolveByteRange(rangeHeader, sizeBytes);
  if (range === "unsatisfiable") return unsatisfiable();
  const body = streamFileParts(file, range ? sliceParts(parts, range) : parts);
  return soundResponse(body, contentType, { range, sizeBytes });
}

/**
 * What the artist's own players stream: the lighter MP3 copy when the page asked for it and it
 * is there, else the original where browsers can play it. Never a download.
 */
export async function streamResponse(
  audio: StoredStreamFile,
  rangeHeader: string | null,
  copyWanted: boolean,
): Promise<Response> {
  const packedKey = audio.packedAt === null ? null : packedKeyOf(audio.storageKey);
  const [first, ...rest] = streamSources(
    { ...audio, packedKey, originalRemoved: audio.originalRemovedAt !== null },
    copyWanted,
  );
  if (!first) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  let response = await audioResponse(first, rangeHeader);
  // A copy missing from storage still leaves the original to play.
  for (const next of rest) {
    if (response.status !== 404) break;
    response = await audioResponse(next, rangeHeader);
  }
  return response;
}

/** A finished file on disk: the upload itself, or a recipient's marked copy. */
export interface DownloadFile {
  path: string;
  format: AudioFormat;
}

/** The download's bytes: the file with the track's tag in it. */
async function taggedParts(
  audio: DownloadFile,
  size: number,
  tag: Uint8Array,
): Promise<FilePart[]> {
  // On a server that marks nothing these go out exactly as they were uploaded.
  if (audio.format === "flac" || audio.format === "aiff") {
    return [{ kind: "file", start: 0, end: size }];
  }
  const read = (offset: number, length: number) => readFileBytes(audio.path, offset, length);
  if (audio.format === "mp3") {
    return taggedMp3Parts(size, leadingId3Size(await read(0, 10)), tag);
  }
  const chunks = await readRiffChunks(size, read);
  // A WAVE file LinkTrack cannot safely re-chunk goes out exactly as it is.
  return chunks === null
    ? [{ kind: "file", start: 0, end: size }]
    : taggedWavParts(size, chunks, tag);
}

/**
 * A file as a download, tagged with the track's details and named after it
 * (unless it has a name of its own), so it lands tidy in a DJ's library. The
 * file on disk never changes; ranges are served from the tagged whole, so
 * resumed downloads fit.
 */
export async function taggedDownloadResponse(
  audio: DownloadFile,
  track: AudioTagFields & { version: string | null },
  rangeHeader: string | null,
  fileName: string = downloadFileName(track, audio.format),
): Promise<Response> {
  const size = await fileSize(audio.path);
  if (size === null) {
    log.warn("a file to download is missing from storage");
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const parts = await taggedParts(audio, size, id3v2Tag(track));
  const total = partsSize(parts);
  const base = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const range = resolveByteRange(rangeHeader, total);
  if (range === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { ...base, "Content-Range": `bytes */${total}` },
    });
  }
  const headers = new Headers({
    ...base,
    "Content-Type": AUDIO_CONTENT_TYPES[audio.format],
    "Content-Disposition": attachmentDisposition(fileName),
    "Content-Length": String(range ? range.end - range.start + 1 : total),
  });
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${total}`);
  const body = streamFileParts(audio.path, range ? sliceParts(parts, range) : parts);
  return new Response(body, { status: range ? 206 : 200, headers });
}
