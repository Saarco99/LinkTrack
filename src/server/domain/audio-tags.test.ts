import { describe, expect, it } from "vitest";
import {
  concat,
  downloadFileName,
  id3v2Tag,
  leadingId3Size,
  partsSize,
  readRiffChunks,
  sliceParts,
  taggedMp3Parts,
  taggedWavParts,
  type AudioTagFields,
  type FilePart,
} from "./audio-tags";

const fields: AudioTagFields = {
  title: "Night Drive",
  artist: "Nova Lights",
  label: null,
  bpm: 124,
  musicalKey: "A minor",
  genre: "Melodic House",
  comment: "Unreleased promo. Please do not share.",
};

const ascii = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function syncsafeValue(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 21) |
    ((bytes[offset + 1] ?? 0) << 14) |
    ((bytes[offset + 2] ?? 0) << 7) |
    (bytes[offset + 3] ?? 0)
  );
}

/** Frame id → text, for a tag id3v2Tag wrote. */
function frames(tag: Uint8Array): Map<string, Uint8Array> {
  const found = new Map<string, Uint8Array>();
  let offset = 10;
  const end = 10 + syncsafeValue(tag, 6);
  while (offset < end) {
    const id = ascii(tag.subarray(offset, offset + 4));
    const size = syncsafeValue(tag, offset + 4);
    found.set(id, tag.subarray(offset + 10, offset + 10 + size));
    offset += 10 + size;
  }
  return found;
}

/** Renders parts against a fake file, to compare whole outputs. */
function render(parts: FilePart[], file: Uint8Array): Uint8Array {
  return concat(
    parts.map((part) => (part.kind === "bytes" ? part.data : file.subarray(part.start, part.end))),
  );
}

function wav(chunks: [string, Uint8Array][], options: { dropLastPad?: boolean } = {}): Uint8Array {
  const body: Uint8Array[] = [];
  chunks.forEach(([id, data], index) => {
    const header = new Uint8Array(8);
    header.set(new TextEncoder().encode(id));
    new DataView(header.buffer).setUint32(4, data.byteLength, true);
    const last = index === chunks.length - 1;
    const pad = data.byteLength % 2 === 1 && !(last && options.dropLastPad);
    body.push(header, data, pad ? Uint8Array.of(0) : new Uint8Array(0));
  });
  const rest = concat(body);
  const head = new Uint8Array(12);
  head.set(new TextEncoder().encode("RIFF"));
  new DataView(head.buffer).setUint32(4, 4 + rest.byteLength, true);
  head.set(new TextEncoder().encode("WAVE"), 8);
  return concat([head, rest]);
}

const reader = (file: Uint8Array) => async (offset: number, length: number) =>
  file.subarray(offset, offset + length);

describe("id3v2Tag", () => {
  it("writes an ID3v2.4 header and UTF-8 text frames", () => {
    const tag = id3v2Tag(fields);
    expect(ascii(tag.subarray(0, 3))).toBe("ID3");
    expect([...tag.subarray(3, 6)]).toEqual([4, 0, 0]);
    expect(syncsafeValue(tag, 6)).toBe(tag.byteLength - 10);
    const found = frames(tag);
    expect([...found.keys()]).toEqual(["TIT2", "TPE1", "TBPM", "TKEY", "TCON", "COMM"]);
    expect(found.get("TIT2")?.[0]).toBe(3);
    expect(ascii(found.get("TIT2")!.subarray(1))).toBe("Night Drive");
    expect(ascii(found.get("TBPM")!.subarray(1))).toBe("124");
    const comment = found.get("COMM")!;
    expect(ascii(comment.subarray(1, 4))).toBe("eng");
    expect(comment[4]).toBe(0);
    expect(ascii(comment.subarray(5))).toBe(fields.comment);
  });

  it("skips empty fields and strips control characters", () => {
    const found = frames(
      id3v2Tag({ ...fields, artist: "  ", genre: null, title: "Line\nbreak", bpm: null }),
    );
    expect(found.has("TPE1")).toBe(false);
    expect(found.has("TCON")).toBe(false);
    expect(found.has("TBPM")).toBe(false);
    expect(ascii(found.get("TIT2")!.subarray(1))).toBe("Line break");
  });

  it("keeps non-ASCII names intact", () => {
    const found = frames(id3v2Tag({ ...fields, artist: "Ólafur Ārnalds" }));
    expect(new TextDecoder().decode(found.get("TPE1")!.subarray(1))).toBe("Ólafur Ārnalds");
  });

  it("is recognised by leadingId3Size", () => {
    const tag = id3v2Tag(fields);
    expect(leadingId3Size(tag)).toBe(tag.byteLength);
  });
});

describe("leadingId3Size", () => {
  it("is 0 without a tag", () => {
    expect(leadingId3Size(Uint8Array.of(0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0))).toBe(0);
    expect(leadingId3Size(new Uint8Array(3))).toBe(0);
  });

  it("counts a footer", () => {
    const head = Uint8Array.of(0x49, 0x44, 0x33, 4, 0, 0x10, 0, 0, 1, 0);
    expect(leadingId3Size(head)).toBe(10 + 128 + 10);
  });

  it("ignores a size that is not syncsafe", () => {
    expect(leadingId3Size(Uint8Array.of(0x49, 0x44, 0x33, 4, 0, 0, 0x80, 0, 0, 0))).toBe(0);
  });
});

describe("taggedMp3Parts", () => {
  it("puts the tag in front and drops the old one", () => {
    const old = id3v2Tag({ ...fields, title: "Old" });
    const audio = Uint8Array.of(0xff, 0xfb, 1, 2, 3);
    const file = concat([old, audio]);
    const tag = id3v2Tag(fields);
    const out = render(taggedMp3Parts(file.byteLength, leadingId3Size(file), tag), file);
    expect(out).toEqual(concat([tag, audio]));
  });

  it("keeps a file without a tag whole", () => {
    const file = Uint8Array.of(0xff, 0xfb, 1, 2);
    const tag = id3v2Tag(fields);
    expect(render(taggedMp3Parts(file.byteLength, 0, tag), file)).toEqual(concat([tag, file]));
  });
});

describe("WAVE tagging", () => {
  const fmt = new Uint8Array(16).fill(7);
  const data = Uint8Array.of(1, 2, 3, 4, 5);

  it("reads the chunk list", async () => {
    const file = wav([
      ["fmt ", fmt],
      ["data", data],
    ]);
    expect(await readRiffChunks(file.byteLength, reader(file))).toEqual([
      { id: "fmt ", offset: 12, size: 16 },
      { id: "data", offset: 36, size: 5 },
    ]);
  });

  it("refuses files that are not WAVE or are cut short", async () => {
    const notWave = new TextEncoder().encode("RIFF\0\0\0\0AVI LIST");
    expect(await readRiffChunks(notWave.byteLength, reader(notWave))).toBeNull();
    const file = wav([["data", data]]);
    const cut = file.subarray(0, file.byteLength - 3);
    expect(await readRiffChunks(cut.byteLength, reader(cut))).toBeNull();
  });

  it("adds an id3 chunk at the end, replaces an old one and fixes the RIFF size", async () => {
    const file = wav([
      ["fmt ", fmt],
      ["id3 ", Uint8Array.of(9, 9, 9)],
      ["data", data],
    ]);
    const tag = id3v2Tag(fields);
    const chunks = await readRiffChunks(file.byteLength, reader(file));
    const out = render(taggedWavParts(file.byteLength, chunks!, tag), file);

    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    expect(ascii(out.subarray(0, 4))).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(out.byteLength - 8);
    const rechunked = await readRiffChunks(out.byteLength, reader(out));
    expect(rechunked?.map((chunk) => chunk.id)).toEqual(["fmt ", "data", "id3 "]);
    const id3 = rechunked!.at(-1)!;
    expect(out.subarray(id3.offset + 8, id3.offset + 8 + id3.size)).toEqual(tag);
    expect(out.byteLength % 2).toBe(0);
  });

  it("pads a last chunk that lacks its pad byte", async () => {
    const file = wav([["data", data]], { dropLastPad: true });
    const chunks = await readRiffChunks(file.byteLength, reader(file));
    const out = render(taggedWavParts(file.byteLength, chunks!, id3v2Tag(fields)), file);
    const rechunked = await readRiffChunks(out.byteLength, reader(out));
    expect(rechunked?.map((chunk) => chunk.id)).toEqual(["data", "id3 "]);
  });
});

describe("sliceParts", () => {
  const file = Uint8Array.from({ length: 20 }, (_, index) => index);
  const parts: FilePart[] = [
    { kind: "bytes", data: Uint8Array.of(100, 101, 102) },
    { kind: "file", start: 5, end: 15 },
    { kind: "bytes", data: Uint8Array.of(200, 201) },
  ];
  const whole = render(parts, file);

  it("covers every range of the whole exactly", () => {
    expect(partsSize(parts)).toBe(15);
    for (let start = 0; start < 15; start++) {
      for (let end = start; end < 15; end++) {
        expect(render(sliceParts(parts, { start, end }), file)).toEqual(
          whole.subarray(start, end + 1),
        );
      }
    }
  });
});

describe("downloadFileName", () => {
  it("names the file after the artist, title and version", () => {
    expect(
      downloadFileName(
        { artist: "Nova Lights", title: "Night Drive", version: "Extended Mix" },
        "wav",
      ),
    ).toBe("Nova Lights - Night Drive (Extended Mix).wav");
    expect(downloadFileName({ artist: null, title: "Night Drive", version: null }, "mp3")).toBe(
      "Night Drive.mp3",
    );
  });

  it("removes characters file systems refuse", () => {
    expect(downloadFileName({ artist: "A/B", title: 'What?: "x"', version: null }, "mp3")).toBe(
      "AB - What x.mp3",
    );
    expect(downloadFileName({ artist: null, title: "///", version: null }, "mp3")).toBe(
      "track.mp3",
    );
  });
});
