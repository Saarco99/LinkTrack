import "server-only";
import { logger } from "@/lib/logger";
import { deleteUpload, openUpload } from "@/server/storage/uploads";

/*
 * Small images that pages show to anybody who has their random address: the
 * artist's picture and their logo.
 */

const log = logger.child({ component: "public-image" });

export interface StoredImage {
  storageKey: string;
  contentType: string;
}

/** Deletes a file that nothing refers to any more. A failure only leaves it behind. */
export async function removeImageFile(key: string): Promise<void> {
  try {
    await deleteUpload(key);
  } catch (error) {
    log.warn("could not delete an image file", { error });
  }
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

/**
 * The image for its public URL. Callers pass null for a malformed id, an
 * unknown one and a removed image, and the same 404 answers all of them, so
 * ids cannot be probed. The id changes with every upload, so the browser may
 * keep the bytes for a year; "private" keeps shared caches from holding on to
 * an image the artist removed.
 */
export async function publicImageResponse(image: StoredImage | null): Promise<Response> {
  if (!image) return notFound();
  const opened = await openUpload(image.storageKey, () => null);
  if (opened === null || opened === "unsatisfiable") {
    log.warn("an image is missing from storage");
    return notFound();
  }
  return new Response(opened.body, {
    status: 200,
    headers: {
      "Content-Type": image.contentType,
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
