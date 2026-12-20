import { encodeCanvas, openImage } from "@/lib/browser-image";
import {
  fitLogo,
  isLogoSize,
  logoLimits,
  logoTone,
  visibleArea,
  type LogoTone,
} from "@/server/domain/listening-logo";

/** A logo that is ready to send, and to show in the preview before that. */
export interface PickedLogo {
  blob: Blob;
  /** Lives until `URL.revokeObjectURL`. */
  src: string;
  width: number;
  height: number;
  tone: LogoTone;
}

export type LogoFileError = "not_image" | "svg" | "unreadable" | "blank" | "too_small";

/** Large enough to find a logo's edges in, small enough for a phone's memory. */
const SCAN_SIDE = 1600;

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context) context.imageSmoothingQuality = "high";
  return { canvas, context };
}

/**
 * Cuts off the empty edge many logo files have, makes the rest small enough,
 * and writes it again, which drops everything but its pixels.
 */
export async function readLogo(
  file: File,
): Promise<{ ok: true; logo: PickedLogo } | { ok: false; error: LogoFileError }> {
  if (file.type === "image/svg+xml") return { ok: false, error: "svg" };
  if (file.type !== "" && !file.type.startsWith("image/")) return { ok: false, error: "not_image" };
  const picked = await openImage(file);
  if (!picked) return { ok: false, error: "unreadable" };
  try {
    const { image } = picked;
    const whole = { width: image.naturalWidth, height: image.naturalHeight };
    const shrink = Math.min(1, SCAN_SIDE / Math.max(whole.width, whole.height));
    const scan = canvasOf(
      Math.max(1, Math.round(whole.width * shrink)),
      Math.max(1, Math.round(whole.height * shrink)),
    );
    if (!scan.context) return { ok: false, error: "unreadable" };
    const { width: scanWidth, height: scanHeight } = scan.canvas;
    scan.context.drawImage(image, 0, 0, scanWidth, scanHeight);
    const area = visibleArea(scan.context.getImageData(0, 0, scanWidth, scanHeight));
    if (!area) return { ok: false, error: "blank" };

    const part = {
      x: (area.x / scanWidth) * whole.width,
      y: (area.y / scanHeight) * whole.height,
      width: (area.width / scanWidth) * whole.width,
      height: (area.height / scanHeight) * whole.height,
    };
    // Safari writes PNGs, which can be too heavy for a detailed logo: then smaller.
    for (let scale = 1; scale > 0.2; scale *= 0.7) {
      const size = fitLogo(part, scale);
      if (!isLogoSize(size)) break;
      const { canvas, context } = canvasOf(size.width, size.height);
      if (!context) return { ok: false, error: "unreadable" };
      context.drawImage(
        image,
        part.x,
        part.y,
        part.width,
        part.height,
        0,
        0,
        size.width,
        size.height,
      );
      const tone = logoTone(context.getImageData(0, 0, size.width, size.height));
      const blob = await encodeCanvas(canvas, "image/png");
      if (!blob) return { ok: false, error: "unreadable" };
      if (blob.size > logoLimits.maxBytes) continue;
      return { ok: true, logo: { blob, src: URL.createObjectURL(blob), ...size, tone } };
    }
    return { ok: false, error: "too_small" };
  } finally {
    URL.revokeObjectURL(picked.url);
  }
}
