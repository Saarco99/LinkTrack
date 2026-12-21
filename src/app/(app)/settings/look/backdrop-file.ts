import { encodeCanvas, openImage } from "@/lib/browser-image";
import { backdropLimits, fitBackdrop, isBackdropSize } from "@/server/domain/listening-style";

/** A background picture that is ready to send, and to show in the preview before that. */
export interface PickedBackdrop {
  blob: Blob;
  /** Lives until `URL.revokeObjectURL`. */
  src: string;
  width: number;
  height: number;
}

export type BackdropFileError = "not_image" | "svg" | "unreadable" | "too_small" | "too_large";

/**
 * Shrinks the photo to at most 1920 pixels a side and writes it again, which
 * drops everything but its pixels: the camera, the GPS position and the rest.
 */
export async function readBackdrop(
  file: File,
): Promise<{ ok: true; picture: PickedBackdrop } | { ok: false; error: BackdropFileError }> {
  if (file.type === "image/svg+xml") return { ok: false, error: "svg" };
  if (file.type !== "" && !file.type.startsWith("image/")) return { ok: false, error: "not_image" };
  const picked = await openImage(file);
  if (!picked) return { ok: false, error: "unreadable" };
  try {
    const { image } = picked;
    const whole = { width: image.naturalWidth, height: image.naturalHeight };
    if (!isBackdropSize(fitBackdrop(whole))) return { ok: false, error: "too_small" };
    // A detailed photo can be too heavy at full size: then a little smaller.
    for (let scale = 1; scale > 0.3; scale *= 0.8) {
      const size = fitBackdrop(whole, scale);
      if (!isBackdropSize(size)) break;
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) return { ok: false, error: "unreadable" };
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, size.width, size.height);
      const blob = await encodeCanvas(canvas, "image/jpeg");
      if (!blob) return { ok: false, error: "unreadable" };
      if (blob.size > backdropLimits.maxBytes) continue;
      return { ok: true, picture: { blob, src: URL.createObjectURL(blob), ...size } };
    }
    return { ok: false, error: "too_large" };
  } finally {
    URL.revokeObjectURL(picked.url);
  }
}
