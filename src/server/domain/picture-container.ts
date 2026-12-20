import { sniffPictureFormat, type PictureFormat } from "./artist-picture";
import type { LogoFormat } from "./listening-logo";

/*
 * The server's own check of an uploaded picture or logo. The artist's browser already
 * re-encoded it, which drops EXIF data, but the server cannot trust that: a
 * hand-made request could carry a camera's GPS position or an appended file.
 * This walks the JPEG, WebP or PNG container without decoding pixels, keeps
 * only the parts needed to show the image, and reads its size.
 */

export interface Cleaned<Format> {
  format: Format;
  width: number;
  height: number;
  bytes: Uint8Array;
}
export type CleanedPicture = Cleaned<PictureFormat>;

const u16be = (bytes: Uint8Array, at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u24le = (bytes: Uint8Array, at: number) =>
  (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
const u32le = (bytes: Uint8Array, at: number) =>
  (u24le(bytes, at) + (bytes[at + 3] ?? 0) * 0x1000000) >>> 0;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
/** Start-of-frame markers, which carry the image size (not DHT, JPG or DAC). */
const isStartOfFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;
/**
 * APP1–APP13 and APP15 hold EXIF, XMP, ICC profiles, IPTC and maker notes;
 * COM is free text. APP0 (JFIF) and APP14 (Adobe colour transform) are kept:
 * they carry no personal data and the colours depend on them.
 */
const isMetadata = (marker: number) =>
  (marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe;

function cleanJpeg(bytes: Uint8Array): Cleaned<"jpeg"> | null {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // Any number of 0xFF fill bytes may come before a marker.
    while (bytes[at + 1] === 0xff) at += 1;
    const marker = bytes[at + 1] ?? 0;
    if (marker === EOI) {
      // Whatever follows the end of the image is dropped.
      kept.push(bytes.subarray(at, at + 2));
      return size ? { format: "jpeg", ...size, bytes: concat(kept) } : null;
    }
    if (isRestart(marker) || marker === 0x01) {
      kept.push(bytes.subarray(at, at + 2));
      at += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (isStartOfFrame(marker)) {
      if (length < 7 || size) return null;
      size = { height: u16be(bytes, at + 5), width: u16be(bytes, at + 7) };
    }
    if (!isMetadata(marker)) kept.push(bytes.subarray(at, end));
    at = end;
    if (marker === SOS) {
      // Entropy-coded data runs to the next marker that is not a stuffed
      // 0xFF00 or a restart marker.
      let scan = at;
      while (scan + 1 < bytes.length) {
        const next = bytes[scan + 1] ?? 0;
        if (bytes[scan] === 0xff && next !== 0x00 && !isRestart(next)) break;
        scan += bytes[scan] === 0xff ? 2 : 1;
      }
      kept.push(bytes.subarray(at, scan));
      at = scan;
    }
  }
  return null;
}

/** WebP chunks a still image needs; EXIF, XMP, ICCP and unknown chunks go. */
const WEBP_KEPT = new Set(["VP8X", "VP8 ", "VP8L", "ALPH"]);
const VP8X_ICC = 0x20;
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;
const VP8X_ANIMATION = 0x02;

function vp8Size(data: Uint8Array): { width: number; height: number } | null {
  // A key frame: a 3-byte tag, then the start code 9D 01 2A.
  if (data.length < 10 || data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) return null;
  return {
    width: ((data[6] ?? 0) | ((data[7] ?? 0) << 8)) & 0x3fff,
    height: ((data[8] ?? 0) | ((data[9] ?? 0) << 8)) & 0x3fff,
  };
}

function vp8lSize(data: Uint8Array): { width: number; height: number } | null {
  if (data.length < 5 || data[0] !== 0x2f) return null;
  const bits = u32le(data, 1);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

function cleanWebp(bytes: Uint8Array): Cleaned<"webp"> | null {
  if (bytes.length < 12) return null;
  const end = 8 + u32le(bytes, 4);
  if (end > bytes.length) return null;
  const kept: Uint8Array[] = [];
  let canvas: { width: number; height: number } | null = null;
  let frame: { width: number; height: number } | null = null;
  let at = 12;
  while (at + 8 <= end) {
    const fourCC = String.fromCharCode(...bytes.subarray(at, at + 4));
    const length = u32le(bytes, at + 4);
    const dataEnd = at + 8 + length;
    if (dataEnd > end) return null;
    const data = bytes.subarray(at + 8, dataEnd);
    const chunkEnd = Math.min(dataEnd + (length % 2), end);
    if (fourCC === "ANIM" || fourCC === "ANMF") return null;
    if (fourCC === "VP8X") {
      if (length < 10 || kept.length > 0) return null;
      const flags = data[0] ?? 0;
      if (flags & VP8X_ANIMATION) return null;
      canvas = { width: u24le(data, 4) + 1, height: u24le(data, 7) + 1 };
      const chunk = bytes.slice(at, chunkEnd);
      chunk[8] = flags & ~(VP8X_ICC | VP8X_EXIF | VP8X_XMP);
      kept.push(chunk);
    } else if (WEBP_KEPT.has(fourCC)) {
      if (fourCC === "VP8 " || fourCC === "VP8L") {
        if (frame) return null;
        frame = fourCC === "VP8 " ? vp8Size(data) : vp8lSize(data);
        if (!frame) return null;
      }
      kept.push(bytes.subarray(at, chunkEnd));
    }
    at = chunkEnd;
  }
  if (!frame) return null;
  if (canvas && (canvas.width !== frame.width || canvas.height !== frame.height)) return null;
  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 4), 0);
  new DataView(header.buffer).setUint32(4, 4 + body.byteLength, true);
  header.set(bytes.subarray(8, 12), 8);
  return { format: "webp", ...frame, bytes: concat([header, body]) };
}

const u32be = (bytes: Uint8Array, at: number) =>
  ((bytes[at] ?? 0) * 0x1000000 + (u16be(bytes, at + 1) << 8) + (bytes[at + 3] ?? 0)) >>> 0;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/**
 * PNG chunks a still image needs: size, palette, transparency and pixels. Text,
 * dates, EXIF, colour profiles and unknown chunks go.
 */
const PNG_KEPT = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((value, at) => bytes[at] === value);
}

function cleanPng(bytes: Uint8Array): Cleaned<"png"> | null {
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let size: { width: number; height: number } | null = null;
  let hasPixels = false;
  let at = 8;
  // Each chunk: its length, its name, its data and a checksum of both.
  while (at + 12 <= bytes.length) {
    const length = u32be(bytes, at);
    const end = at + 12 + length;
    if (end > bytes.length) return null;
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if ((name === "IHDR") !== (size === null)) return null;
    // An animated PNG.
    if (name === "acTL") return null;
    if (name === "IHDR") {
      if (length !== 13) return null;
      size = { width: u32be(bytes, at + 8), height: u32be(bytes, at + 12) };
    }
    if (name === "IDAT") hasPixels = true;
    if (PNG_KEPT.has(name)) kept.push(bytes.subarray(at, end));
    if (name === "IEND") {
      // Whatever follows the end of the image is dropped.
      return size && hasPixels ? { format: "png", ...size, bytes: concat(kept) } : null;
    }
    at = end;
  }
  return null;
}

/**
 * The picture without its metadata, or null when it is not a well-formed
 * still JPEG or WebP. Anything after the image's end is dropped too.
 */
export function cleanPicture(bytes: Uint8Array): CleanedPicture | null {
  const format = sniffPictureFormat(bytes.subarray(0, 12));
  if (format === "jpeg") return cleanJpeg(bytes);
  if (format === "webp") return cleanWebp(bytes);
  return null;
}

/** The same for a logo: WebP or PNG, the two formats that can be see-through. */
export function cleanLogo(bytes: Uint8Array): Cleaned<LogoFormat> | null {
  if (isPng(bytes)) return cleanPng(bytes);
  return sniffPictureFormat(bytes.subarray(0, 12)) === "webp" ? cleanWebp(bytes) : null;
}
