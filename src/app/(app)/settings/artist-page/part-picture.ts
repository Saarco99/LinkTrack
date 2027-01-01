import { encodeCanvas, openImage } from "@/lib/browser-image";
import { partPictureLimits } from "@/server/domain/artist-page/editor";
import { cropSquare } from "@/server/domain/artist-picture";

export type PartPictureError = "not_image" | "unreadable";

/**
 * The middle of a picture as a small square, which is all a row of the page
 * shows. Writing it again drops the camera, the place and everything else the
 * file carried.
 */
export async function readPartPicture(
  file: File,
): Promise<{ ok: true; blob: Blob } | { ok: false; error: PartPictureError }> {
  if (file.type !== "" && !file.type.startsWith("image/")) return { ok: false, error: "not_image" };
  const picked = await openImage(file);
  if (!picked) return { ok: false, error: "unreadable" };
  try {
    const { image } = picked;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    const { x, y, side } = cropSquare(size, 1, { x: size.width / 2, y: size.height / 2 });
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = partPictureLimits.sizePx;
    const context = canvas.getContext("2d");
    if (!context) return { ok: false, error: "unreadable" };
    context.imageSmoothingQuality = "high";
    // A JPEG has no see-through parts: they would be black without this.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, x, y, side, side, 0, 0, canvas.width, canvas.height);
    const blob = await encodeCanvas(canvas, "image/jpeg");
    return blob && blob.size <= partPictureLimits.maxBytes
      ? { ok: true, blob }
      : { ok: false, error: "unreadable" };
  } finally {
    URL.revokeObjectURL(picked.url);
  }
}
