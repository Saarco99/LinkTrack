/*
 * The artist's profile picture. The artist's browser crops and re-encodes the
 * photo (see the picture editor in settings), so the server needs no image
 * library: it checks that what arrives is a small 512 px WebP or JPEG and
 * strips its metadata (see picture-container.ts).
 */

export const PICTURE_FORMATS = ["webp", "jpeg"] as const;
export type PictureFormat = (typeof PICTURE_FORMATS)[number];

export const PICTURE_CONTENT_TYPES: Record<PictureFormat, string> = {
  webp: "image/webp",
  jpeg: "image/jpeg",
};

export const PICTURE_EXTENSIONS: Record<PictureFormat, "webp" | "jpg"> = {
  webp: "webp",
  jpeg: "jpg",
};

export const pictureLimits = {
  /** Width and height of the square the browser sends. */
  sizePx: 512,
  // A 512×512 WebP or JPEG at high quality is well under 200 KB.
  maxBytes: 1024 * 1024,
} as const;

/**
 * The format from the file's first bytes, never from its name or the
 * browser's type: a renamed file must not be stored as a picture.
 */
export function sniffPictureFormat(head: Uint8Array): PictureFormat | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...head.subarray(start, end));
  if (head.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  return null;
}

/** 128 random bits in base64url, new for every upload. */
const PICTURE_ID = /^[A-Za-z0-9_-]{22}$/;

/** Cheap shape check before any database lookup. */
export function isPictureId(value: string): boolean {
  return PICTURE_ID.test(value);
}

/**
 * Where the picture is served. The id changes with every upload, so the URL
 * is its version and browsers may keep it for a year.
 */
export function artistPicturePath(pictureId: string): string {
  return `/artist-picture/${pictureId}`;
}

/** "Nova Lights" → "NL", "nova" → "N": the stand-in when there is no picture. */
export function artistInitials(name: string): string {
  const words = name
    .normalize("NFC")
    .split(/[\s\-_.]+/u)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter((word) => word !== "");
  const first = words[0];
  if (first === undefined) return "?";
  const last = words.length > 1 ? words.at(-1) : undefined;
  // Array.from splits by code point, so a letter outside the BMP stays whole.
  const initial = (word: string) => (Array.from(word)[0] ?? "").toLocaleUpperCase();
  return initial(first) + (last ? initial(last) : "");
}

export const pictureZoom = { min: 1, max: 4, step: 0.05 } as const;

export interface CropRect {
  x: number;
  y: number;
  side: number;
}

/**
 * The square of the photo the picture shows: the largest square at zoom 1,
 * smaller as the artist zooms in, around `center` (in the photo's pixels) but
 * never past its edges.
 */
export function cropSquare(
  image: { width: number; height: number },
  zoom: number,
  center: { x: number; y: number },
): CropRect {
  const clamped = Math.min(Math.max(zoom, pictureZoom.min), pictureZoom.max);
  const side = Math.min(image.width, image.height) / clamped;
  const within = (value: number, length: number) =>
    Math.min(Math.max(value, side / 2), length - side / 2);
  return {
    x: within(center.x, image.width) - side / 2,
    y: within(center.y, image.height) - side / 2,
    side,
  };
}
