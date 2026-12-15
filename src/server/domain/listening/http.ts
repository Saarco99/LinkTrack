const SINGLE_RANGE = /^bytes=(\d{0,15})-(\d{0,15})$/;

/**
 * The Range header worth passing to the audio host: one byte range, as
 * browsers send for seeking. Anything else is dropped, and the full file is
 * served instead, which RFC 9110 allows.
 */
export function singleByteRange(header: string | null): string | null {
  const match = header === null ? null : SINGLE_RANGE.exec(header.trim());
  if (!match) return null;
  const [, start = "", end = ""] = match;
  if (start === "" && end === "") return null;
  if (start !== "" && end !== "" && Number(end) < Number(start)) return null;
  return `bytes=${start}-${end}`;
}

export type ByteRange = { start: number; end: number };

/**
 * The bytes of a file of `size` that a Range header asks for, inclusive:
 * null for the whole file (no header, or one not worth honouring), or
 * "unsatisfiable" for a range past the end (answered with 416).
 */
export function resolveByteRange(
  header: string | null,
  size: number,
): ByteRange | "unsatisfiable" | null {
  const range = singleByteRange(header);
  if (range === null) return null;
  const [start = "", end = ""] = range.slice("bytes=".length).split("-");
  if (start === "") {
    // A suffix: the last N bytes.
    const length = Number(end);
    if (length === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const first = Number(start);
  if (first >= size) return "unsatisfiable";
  const last = end === "" ? size - 1 : Math.min(Number(end), size - 1);
  return { start: first, end: last };
}

/** A download counts once, not for every resumed or partial request. */
export function isFirstByteRequest(range: string | null): boolean {
  return range === null || /^bytes=0-/.test(range);
}

/** The last path segment of a stored link, such as a Dropbox file name. */
export function fileNameFromUrl(url: string): string | null {
  let segment: string | undefined;
  try {
    segment = new URL(url).pathname.split("/").filter(Boolean).at(-1);
    segment = segment === undefined ? undefined : decodeURIComponent(segment);
  } catch {
    return null;
  }
  const clean = segment
    ?.normalize("NFC")
    .replace(/[\p{Cc}\\/:*?"<>|]/gu, "")
    .trim();
  return clean ? clean.slice(0, 200) : null;
}

/** `attachment` with an ASCII fallback and the exact name in RFC 5987 form. */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^A-Za-z0-9._ ()-]/g, "_");
  // RFC 5987 also reserves the characters encodeURIComponent leaves alone.
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
