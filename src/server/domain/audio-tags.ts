import type { AudioFormat } from "./audio";
import type { ByteRange } from "./listening/http";

/*
 * Track details written into downloaded files, so a promo lands in a DJ's
 * library with the right artist, title, BPM and key. The stored upload is
 * never changed: the tag is put in front (MP3) or in a chunk (WAV) while the
 * file streams out, as a list of parts. Written by hand on purpose: ID3v2.4
 * text frames are simple, and no audio library is needed on the server.
 */

export interface AudioTagFields {
  title: string;
  artist: string | null;
  label: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  comment: string | null;
}

const TEXT_MAX = 200;
const COMMENT_MAX = 500;
/** ID3 sizes are 28-bit "syncsafe" numbers. */
const SYNCSAFE_MAX = 2 ** 28 - 1;

function clean(value: string | null, max: number): string | null {
  if (value === null) return null;
  const text = value
    .normalize("NFC")
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, max);
  return text === "" ? null : text;
}

function syncsafe(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > SYNCSAFE_MAX) {
    throw new RangeError("ID3 size out of range");
  }
  return Uint8Array.of(
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  );
}

function readSyncsafe(bytes: Uint8Array, offset: number): number | null {
  let value = 0;
  for (let index = 0; index < 4; index++) {
    const byte = bytes[offset + index];
    if (byte === undefined || byte > 0x7f) return null;
    value = value * 128 + byte;
  }
  return value;
}

const encoder = new TextEncoder();
/** ID3v2.4 text encoding 3: UTF-8. */
const UTF8 = 0x03;

function frame(id: string, content: Uint8Array): Uint8Array {
  const out = new Uint8Array(10 + content.byteLength);
  out.set(encoder.encode(id), 0);
  out.set(syncsafe(content.byteLength), 4);
  // Bytes 8 and 9: no frame flags.
  out.set(content, 10);
  return out;
}

function textFrame(id: string, value: string): Uint8Array {
  return frame(id, concat([Uint8Array.of(UTF8), encoder.encode(value)]));
}

function commentFrame(value: string): Uint8Array {
  // Encoding, language, an empty description ended by a null byte, then the text.
  return frame(
    "COMM",
    concat([Uint8Array.of(UTF8), encoder.encode("eng"), Uint8Array.of(0), encoder.encode(value)]),
  );
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** A complete ID3v2.4 tag with the fields that are set. */
export function id3v2Tag(fields: AudioTagFields): Uint8Array {
  const frames: Uint8Array[] = [];
  const add = (id: string, value: string | null, max = TEXT_MAX) => {
    const text = clean(value, max);
    if (text !== null) frames.push(id === "COMM" ? commentFrame(text) : textFrame(id, text));
  };
  add("TIT2", fields.title);
  add("TPE1", fields.artist);
  add("TPUB", fields.label);
  add("TBPM", fields.bpm === null ? null : String(Math.round(fields.bpm)));
  add("TKEY", fields.musicalKey);
  add("TCON", fields.genre);
  add("COMM", fields.comment, COMMENT_MAX);
  const body = concat(frames);
  // "ID3", version 2.4.0, no flags, then the size of everything after the header.
  return concat([encoder.encode("ID3"), Uint8Array.of(4, 0, 0), syncsafe(body.byteLength), body]);
}

/**
 * The size of an ID3v2 tag at the start of a file, so it can be replaced
 * instead of stacked: 0 when there is none. Needs the first 10 bytes.
 */
export function leadingId3Size(head: Uint8Array): number {
  if (head.byteLength < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  const size = readSyncsafe(head, 6);
  if (size === null) return 0;
  const hasFooter = ((head[5] ?? 0) & 0x10) !== 0;
  return 10 + size + (hasFooter ? 10 : 0);
}

/** A piece of the file sent to the browser: literal bytes, or a span of the stored file. */
export type FilePart =
  | { kind: "bytes"; data: Uint8Array }
  /** `end` is exclusive. */
  | { kind: "file"; start: number; end: number };

export function partsSize(parts: readonly FilePart[]): number {
  return parts.reduce(
    (size, part) => size + (part.kind === "bytes" ? part.data.byteLength : part.end - part.start),
    0,
  );
}

/** The tag in front, then the MP3 without any tag it already had. */
export function taggedMp3Parts(
  fileSize: number,
  existingTagSize: number,
  tag: Uint8Array,
): FilePart[] {
  const start = Math.min(existingTagSize, fileSize);
  return [
    { kind: "bytes", data: tag },
    ...(start < fileSize ? [{ kind: "file" as const, start, end: fileSize }] : []),
  ];
}

export interface RiffChunk {
  /** Four characters, such as "fmt " or "data". */
  id: string;
  /** Where the 8-byte chunk header starts. */
  offset: number;
  /** The size field: the data, without the header or the pad byte. */
  size: number;
}

export function riffChunkTotal(size: number): number {
  return 8 + size + (size % 2);
}

function uint32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

const ID3_CHUNK = /^id3 $/i;

/**
 * Reads the chunk list of a RIFF/WAVE file from its chunk headers. `read`
 * returns the 8 bytes at an offset. Null when the file is not a WAVE file a
 * tag can safely be added to; it is then served unchanged.
 */
export async function readRiffChunks(
  fileSize: number,
  read: (offset: number, length: number) => Promise<Uint8Array>,
): Promise<RiffChunk[] | null> {
  const header = await read(0, 12);
  const ascii = (bytes: Uint8Array, from: number) =>
    String.fromCharCode(...bytes.subarray(from, from + 4));
  if (header.byteLength < 12 || ascii(header, 0) !== "RIFF" || ascii(header, 8) !== "WAVE") {
    return null;
  }
  const chunks: RiffChunk[] = [];
  let offset = 12;
  // A real file has a handful of chunks; the cap keeps a crafted one cheap.
  while (offset < fileSize && chunks.length < 64) {
    const chunkHeader = await read(offset, 8);
    if (chunkHeader.byteLength < 8) return null;
    const size = new DataView(
      chunkHeader.buffer,
      chunkHeader.byteOffset,
      chunkHeader.byteLength,
    ).getUint32(4, true);
    const total = riffChunkTotal(size);
    // The last chunk may lack its pad byte; anything else past the end is broken.
    if (offset + 8 + size > fileSize) return null;
    chunks.push({ id: ascii(chunkHeader, 0), offset, size });
    offset += total;
  }
  return offset >= fileSize ? chunks : null;
}

/**
 * The WAVE file with an "id3 " chunk at the end (where DJ software looks for
 * it), any earlier one dropped, and the RIFF size fixed to match.
 */
export function taggedWavParts(
  fileSize: number,
  chunks: readonly RiffChunk[],
  tag: Uint8Array,
): FilePart[] {
  const kept = chunks.filter((chunk) => !ID3_CHUNK.test(chunk.id));
  const keptParts: FilePart[] = kept.map((chunk) => ({
    kind: "file",
    start: chunk.offset,
    end: Math.min(chunk.offset + riffChunkTotal(chunk.size), fileSize),
  }));
  // A last chunk without its pad byte needs one before the next chunk starts.
  const lastKept = kept.at(-1);
  const padding =
    lastKept && lastKept.offset + riffChunkTotal(lastKept.size) > fileSize
      ? [{ kind: "bytes" as const, data: Uint8Array.of(0) }]
      : [];
  const id3Chunk = concat([
    encoder.encode("id3 "),
    uint32le(tag.byteLength),
    tag,
    tag.byteLength % 2 === 1 ? Uint8Array.of(0) : new Uint8Array(0),
  ]);
  const body: FilePart[] = [...keptParts, ...padding, { kind: "bytes", data: id3Chunk }];
  const riffSize = 4 + partsSize(body);
  return [
    {
      kind: "bytes",
      data: concat([encoder.encode("RIFF"), uint32le(riffSize), encoder.encode("WAVE")]),
    },
    ...body,
  ];
}

/** The parts that cover an inclusive byte range of the whole. */
export function sliceParts(parts: readonly FilePart[], range: ByteRange): FilePart[] {
  const out: FilePart[] = [];
  let position = 0;
  for (const part of parts) {
    const length = part.kind === "bytes" ? part.data.byteLength : part.end - part.start;
    const from = Math.max(range.start, position);
    const to = Math.min(range.end + 1, position + length);
    if (from < to) {
      const offset = from - position;
      const count = to - from;
      out.push(
        part.kind === "bytes"
          ? { kind: "bytes", data: part.data.subarray(offset, offset + count) }
          : { kind: "file", start: part.start + offset, end: part.start + offset + count },
      );
    }
    position += length;
  }
  return out;
}

/** A safe download name: "Artist - Title (Version).ext". */
export function downloadFileName(
  track: { artist: string | null; title: string; version: string | null },
  extension: AudioFormat,
): string {
  const title = track.version ? `${track.title} (${track.version})` : track.title;
  const name = track.artist ? `${track.artist} - ${title}` : title;
  const safe = name
    .normalize("NFC")
    .replace(/[\p{Cc}\\/:*?"<>|]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  return `${safe === "" ? "track" : safe}.${extension}`;
}
