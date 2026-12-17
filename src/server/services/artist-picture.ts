import "server-only";
import { randomBytes } from "node:crypto";
import { logger } from "@/lib/logger";
import {
  isPictureId,
  PICTURE_CONTENT_TYPES,
  PICTURE_EXTENSIONS,
  pictureLimits,
  sniffPictureFormat,
  type PictureFormat,
} from "@/server/domain/artist-picture";
import {
  deleteArtistPicture,
  findArtistPicture,
  replaceArtistPicture,
} from "@/server/repositories/artist-picture";
import { deleteUpload, newStorageKey, openUpload, writeUpload } from "@/server/storage/uploads";

const log = logger.child({ component: "artist-picture" });

export type PictureUploadError = "not_found" | "empty" | "too_large" | "not_image";
export type PictureUploadResult =
  { ok: true; pictureId: string } | { ok: false; error: PictureUploadError };

async function removeQuietly(key: string): Promise<void> {
  try {
    await deleteUpload(key);
  } catch (error) {
    log.warn("could not delete an artist picture file", { error });
  }
}

/**
 * Stores the picture the artist's browser cropped and re-encoded. The server
 * does not decode it: re-encoding through a canvas already dropped the
 * photo's EXIF data (camera, GPS position), and the type is checked by bytes.
 */
export async function uploadArtistPicture(
  workspaceId: string,
  body: ReadableStream<Uint8Array> | null,
): Promise<PictureUploadResult> {
  if (body === null) return { ok: false, error: "empty" };

  const sniffed: { format: PictureFormat | null } = { format: null };
  const written = await writeUpload(body, {
    maxBytes: pictureLimits.maxBytes,
    keyFor: (head) => {
      sniffed.format = sniffPictureFormat(head);
      return sniffed.format === null
        ? null
        : newStorageKey(workspaceId, PICTURE_EXTENSIONS[sniffed.format]);
    },
  });
  if (!written.ok || sniffed.format === null) {
    const error = written.ok ? "not_image" : written.error;
    return { ok: false, error: error === "refused" ? "not_image" : error };
  }

  const pictureId = randomBytes(16).toString("base64url");
  let saved: Awaited<ReturnType<typeof replaceArtistPicture>>;
  try {
    saved = await replaceArtistPicture(workspaceId, {
      publicId: pictureId,
      storageKey: written.key,
      contentType: PICTURE_CONTENT_TYPES[sniffed.format],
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
  return { ok: true, pictureId };
}

export async function removeArtistPicture(workspaceId: string): Promise<boolean> {
  const key = await deleteArtistPicture(workspaceId);
  if (key === null) return false;
  await removeQuietly(key);
  return true;
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

/**
 * The picture for its public URL. The same 404 answers a malformed id, an
 * unknown one and a removed picture, so ids cannot be probed. The id changes
 * with every upload, so the browser may keep the bytes for a year; "private"
 * keeps shared caches from holding on to a picture the artist removed.
 */
export async function artistPictureResponse(publicId: string): Promise<Response> {
  if (!isPictureId(publicId)) return notFound();
  const picture = await findArtistPicture(publicId);
  if (!picture) return notFound();
  const opened = await openUpload(picture.storageKey, () => null);
  if (opened === null || opened === "unsatisfiable") {
    log.warn("an artist picture is missing from storage");
    return notFound();
  }
  return new Response(opened.body, {
    status: 200,
    headers: {
      "Content-Type": picture.contentType,
      "Content-Length": String(opened.sizeBytes),
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      // Only LinkTrack's own pages may show it; other sites cannot hotlink it.
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
