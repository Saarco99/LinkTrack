import "server-only";
import { randomBytes } from "node:crypto";
import {
  isPictureId,
  PICTURE_CONTENT_TYPES,
  PICTURE_EXTENSIONS,
  pictureLimits,
} from "@/server/domain/artist-picture";
import { cleanPicture } from "@/server/domain/picture-container";
import {
  deleteArtistPicture,
  findArtistPicture,
  replaceArtistPicture,
} from "@/server/repositories/artist-picture";
import { newStorageKey, writeUpload } from "@/server/storage/uploads";
import { publicImageResponse, removeImageFile } from "./public-image";

export type PictureUploadError = "not_found" | "empty" | "too_large" | "not_image";
export type PictureUploadResult =
  { ok: true; pictureId: string } | { ok: false; error: PictureUploadError };

/** The whole body, or why not: a picture is small enough to hold in memory. */
async function readCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: "empty" | "too_large" }> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, error: "too_large" };
    }
    chunks.push(value);
  }
  if (size === 0) return { ok: false, error: "empty" };
  return { ok: true, bytes: Buffer.concat(chunks) };
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/**
 * Stores the picture the artist's browser cropped and re-encoded. The server
 * does not trust that step: it checks the format by its bytes, requires the
 * 512 px square the editor makes, and drops EXIF, XMP, comments and anything
 * appended after the image before the file reaches the disk.
 */
export async function uploadArtistPicture(
  workspaceId: string,
  body: ReadableStream<Uint8Array> | null,
): Promise<PictureUploadResult> {
  if (body === null) return { ok: false, error: "empty" };
  const read = await readCapped(body, pictureLimits.maxBytes);
  if (!read.ok) return read;

  const picture = cleanPicture(read.bytes);
  if (
    picture === null ||
    picture.width !== pictureLimits.sizePx ||
    picture.height !== pictureLimits.sizePx
  ) {
    return { ok: false, error: "not_image" };
  }
  const written = await writeUpload(streamOf(picture.bytes), {
    maxBytes: pictureLimits.maxBytes,
    keyFor: () => newStorageKey(workspaceId, PICTURE_EXTENSIONS[picture.format]),
  });
  if (!written.ok)
    return { ok: false, error: written.error === "too_large" ? "too_large" : "empty" };

  const pictureId = randomBytes(16).toString("base64url");
  let saved: Awaited<ReturnType<typeof replaceArtistPicture>>;
  try {
    saved = await replaceArtistPicture(workspaceId, {
      publicId: pictureId,
      storageKey: written.key,
      contentType: PICTURE_CONTENT_TYPES[picture.format],
      sizeBytes: written.sizeBytes,
    });
  } catch (error) {
    await removeImageFile(written.key);
    throw error;
  }
  if (saved === null) {
    await removeImageFile(written.key);
    return { ok: false, error: "not_found" };
  }
  if (saved.replacedKey !== null) await removeImageFile(saved.replacedKey);
  return { ok: true, pictureId };
}

export async function removeArtistPicture(workspaceId: string): Promise<boolean> {
  const key = await deleteArtistPicture(workspaceId);
  if (key === null) return false;
  await removeImageFile(key);
  return true;
}

/** The picture for its public URL: one lookup by its random id, see `publicImageResponse`. */
export async function artistPictureResponse(publicId: string): Promise<Response> {
  return publicImageResponse(isPictureId(publicId) ? await findArtistPicture(publicId) : null);
}
