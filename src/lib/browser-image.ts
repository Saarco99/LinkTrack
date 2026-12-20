/*
 * For pictures an artist picks in their browser. Drawing one on a canvas and
 * writing it again keeps only its pixels: the camera, the GPS position and
 * whatever else the file carried never leave the browser.
 */

export interface PickedImage {
  image: HTMLImageElement;
  /** Lives until `URL.revokeObjectURL`. */
  url: string;
}

/** Opens the chosen file as an image. HEIC opens wherever the browser can show it (Safari). */
export async function openImage(file: Blob): Promise<PickedImage | null> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new Error("empty image");
    return { image, url };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * The canvas as a WebP, or in the other format where the browser cannot write
 * WebP (Safari): a canvas answers with a PNG when it does not know a type.
 */
export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  fallback: "image/jpeg" | "image/png",
): Promise<Blob | null> {
  for (const type of ["image/webp", fallback]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
    if (blob?.type === type) return blob;
  }
  return null;
}
