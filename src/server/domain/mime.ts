/**
 * A small, tolerant MIME reader (RFC 2045/2046) for the few machine-written
 * emails LinkTrack must understand, such as bounce reports. It reads
 * headers, splits multiparts, opens attached messages and decodes base64 and
 * quoted-printable text. A message cut short (the IMAP fetch is capped) still
 * yields the parts read so far.
 */

export interface MimePart {
  /** Header names in lower case; a repeated header keeps its first value, unfolded. */
  headers: ReadonlyMap<string, string>;
  /** The media type in lower case, such as `text/plain`; `text/plain` when missing. */
  type: string;
  /** Content-Type parameters, names in lower case. */
  params: Readonly<Record<string, string>>;
  /** The decoded content of a leaf part; empty for a multipart. */
  body: string;
  /** The parts of a multipart, or the one message inside `message/rfc822` or `text/rfc822-headers`. */
  parts: MimePart[];
}

// Nesting deeper than this is not something a mail server writes.
const MAX_DEPTH = 6;

/** Types whose content is itself an email (or only its header). */
const EMBEDDED_MESSAGE = new Set([
  "message/rfc822",
  "message/global",
  "text/rfc822-headers",
  "message/rfc822-headers",
  "message/global-headers",
]);

/** Splits `raw` into its header block and body at the first empty line. */
function splitHead(raw: string): { head: string; body: string } {
  // A part with no header lines starts with the empty line itself.
  const empty = /^\r?\n/.exec(raw);
  if (empty) return { head: "", body: raw.slice(empty[0].length) };
  const match = /\r?\n\r?\n/.exec(raw);
  if (!match) return { head: raw, body: "" };
  return { head: raw.slice(0, match.index), body: raw.slice(match.index + match[0].length) };
}

/**
 * `Name: value` fields as in a header block, unfolded (RFC 5322 §2.2.3).
 * Delivery-status blocks (RFC 3464) use the same syntax.
 */
export function parseFields(block: string): Map<string, string> {
  const fields = new Map<string, string>();
  const unfolded = block.replace(/\r?\n(?=[ \t])/g, "");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!/^[\x21-\x39\x3b-\x7e]+$/.test(name) || fields.has(name)) continue;
    fields.set(
      name,
      line
        .slice(colon + 1)
        .replace(/[ \t]+/g, " ")
        .trim(),
    );
  }
  return fields;
}

/** The media type and parameters of a Content-Type value. */
export function parseContentType(value: string | null | undefined): {
  type: string;
  params: Record<string, string>;
} {
  const text = value ?? "";
  const semicolon = text.indexOf(";");
  const type = (semicolon === -1 ? text : text.slice(0, semicolon)).trim().toLowerCase();
  const params: Record<string, string> = {};
  const rest = semicolon === -1 ? "" : text.slice(semicolon);
  for (const match of rest.matchAll(/;\s*([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;]+))/g)) {
    const name = match[1]?.toLowerCase();
    if (name === undefined || name in params) continue;
    params[name] = (match[2] ?? match[3] ?? "").replace(/\\(.)/g, "$1");
  }
  return {
    type: /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type : "text/plain",
    params,
  };
}

function decodeQuotedPrintable(text: string): string {
  const bytes: number[] = [];
  const soft = text.replace(/=\r?\n/g, "");
  for (let index = 0; index < soft.length; index++) {
    const char = soft[index];
    const hex = soft.slice(index + 1, index + 3);
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      index += 2;
    } else {
      bytes.push(...Buffer.from(char ?? "", "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeBody(body: string, encoding: string | undefined): string {
  switch (encoding?.trim().toLowerCase()) {
    case "base64":
      return Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ""), "base64").toString("utf8");
    case "quoted-printable":
      return decodeQuotedPrintable(body);
    default:
      return body;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The bodies between `--boundary` lines; a missing closing line ends the last part. */
function splitMultipart(body: string, boundary: string): string[] {
  const delimiter = new RegExp(`^--${escapeRegExp(boundary)}(--)?[ \\t]*\\r?$`, "gm");
  const parts: string[] = [];
  let start: number | null = null;
  for (const match of body.matchAll(delimiter)) {
    if (start !== null) {
      // The line break before a delimiter belongs to the delimiter.
      parts.push(body.slice(start, match.index).replace(/\r?\n$/, ""));
    }
    if (match[1] === "--") return parts;
    start = match.index + match[0].length + (body[match.index + match[0].length] === "\n" ? 1 : 0);
  }
  if (start !== null) parts.push(body.slice(start));
  return parts;
}

/** Reads one email (or one part of it). Never throws. */
export function parseMime(raw: string, depth = 0): MimePart {
  const { head, body } = splitHead(raw);
  const headers = parseFields(head);
  const { type, params } = parseContentType(headers.get("content-type"));
  const part: MimePart = { headers, type, params, body: "", parts: [] };

  if (depth >= MAX_DEPTH) return part;
  if (type.startsWith("multipart/") && params.boundary) {
    part.parts = splitMultipart(body, params.boundary).map((child) => parseMime(child, depth + 1));
    return part;
  }
  part.body = decodeBody(body, headers.get("content-transfer-encoding"));
  if (EMBEDDED_MESSAGE.has(type)) part.parts = [parseMime(part.body, depth + 1)];
  return part;
}

/** Every part, depth first, the given one included. */
export function* walkParts(part: MimePart): Generator<MimePart> {
  yield part;
  for (const child of part.parts) yield* walkParts(child);
}
