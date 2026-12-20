import { describe, expect, it } from "vitest";
import { cleanLogo, cleanPicture } from "./picture-container";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const u16be = (value: number) => [value >> 8, value & 0xff];
const u16le = (value: number) => [value & 0xff, value >> 8];
const u24le = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
const u32le = (value: number) => [...u24le(value), (value >>> 24) & 0xff];

/** A JPEG marker segment: FF, marker, big-endian length that counts itself. */
const segment = (marker: number, payload: number[]) => [
  0xff,
  marker,
  ...u16be(payload.length + 2),
  ...payload,
];

const jfif = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const exif = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS 52.37N 4.89E")]);
const comment = segment(0xfe, ascii("Shot on a phone"));
const quantTable = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
const frame = (width: number, height: number) =>
  segment(0xc0, [8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0]);
const huffman = segment(0xc4, [0, ...new Array<number>(16).fill(0)]);
const scan = [
  ...segment(0xda, [1, 1, 0, 0, 63, 0]),
  // Entropy-coded data with a stuffed 0xFF00 and a restart marker inside.
  0x12,
  0xff,
  0x00,
  0x34,
  0xff,
  0xd0,
  0x56,
];
const eoi = [0xff, 0xd9];

function jpeg(...parts: number[][]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...parts.flat()]);
}

function chunk(fourCC: string, payload: number[]): number[] {
  const padded = payload.length % 2 === 1 ? [...payload, 0] : payload;
  return [...ascii(fourCC), ...u32le(payload.length), ...padded];
}

function webp(...chunks: number[][]): Uint8Array {
  const body = chunks.flat();
  return new Uint8Array([...ascii("RIFF"), ...u32le(4 + body.length), ...ascii("WEBP"), ...body]);
}

/** A VP8 key frame header: tag, start code, then 14-bit width and height. */
const vp8 = (width: number, height: number) =>
  chunk("VP8 ", [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height), 1, 2, 3]);
const vp8l = (width: number, height: number) => {
  const bits = ((width - 1) | ((height - 1) << 14)) >>> 0;
  return chunk("VP8L", [0x2f, ...u32le(bits), 7, 7]);
};
const vp8x = (flags: number, width: number, height: number) =>
  chunk("VP8X", [flags, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]);

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

describe("cleanPicture: JPEG", () => {
  it("reads the size and keeps a clean picture byte for byte", () => {
    const clean = jpeg(jfif, quantTable, frame(512, 512), huffman, scan, eoi);
    const result = cleanPicture(clean);
    expect(result).toMatchObject({ format: "jpeg", width: 512, height: 512 });
    expect(result?.bytes).toEqual(clean);
  });

  it("drops EXIF, comments and anything after the end of the image", () => {
    const withMetadata = jpeg(
      jfif,
      exif,
      comment,
      quantTable,
      frame(512, 512),
      huffman,
      scan,
      eoi,
      ascii("PK appended zip"),
    );
    const result = cleanPicture(withMetadata);
    expect(result?.bytes).toEqual(jpeg(jfif, quantTable, frame(512, 512), huffman, scan, eoi));
    expect(text(result?.bytes ?? new Uint8Array())).not.toMatch(/GPS|Shot on|PK/);
  });

  it("drops metadata that comes between scans", () => {
    const result = cleanPicture(jpeg(frame(512, 512), scan, comment, scan, eoi));
    expect(result?.bytes).toEqual(jpeg(frame(512, 512), scan, scan, eoi));
  });

  it("refuses a JPEG that is cut short or has no frame", () => {
    expect(cleanPicture(jpeg(jfif, frame(512, 512), scan))).toBeNull();
    expect(cleanPicture(jpeg(jfif, scan, eoi))).toBeNull();
    expect(cleanPicture(jpeg([0xff, 0xe1, 0x40, 0x00, 1, 2]))).toBeNull();
    expect(cleanPicture(jpeg([0x00, 0x00]))).toBeNull();
  });

  it("reports the real size, so a huge image can be refused", () => {
    expect(cleanPicture(jpeg(frame(9000, 300), scan, eoi))).toMatchObject({
      width: 9000,
      height: 300,
    });
  });
});

describe("cleanPicture: WebP", () => {
  it("reads the size of a lossy and a lossless picture", () => {
    expect(cleanPicture(webp(vp8(512, 512)))).toMatchObject({
      format: "webp",
      width: 512,
      height: 512,
    });
    expect(cleanPicture(webp(vp8l(512, 512)))).toMatchObject({ width: 512, height: 512 });
  });

  it("keeps a clean picture byte for byte", () => {
    const clean = webp(vp8(512, 512));
    expect(cleanPicture(clean)?.bytes).toEqual(clean);
  });

  it("drops EXIF, XMP and ICC chunks and clears their flags", () => {
    const withMetadata = webp(
      vp8x(0x20 | 0x10 | 0x08 | 0x04, 512, 512),
      chunk("ICCP", ascii("profile")),
      chunk("ALPH", [1, 2, 3]),
      vp8(512, 512),
      chunk("EXIF", ascii("GPS 52.37N 4.89E")),
      chunk("XMP ", ascii("<x:xmpmeta/>")),
    );
    const result = cleanPicture(withMetadata);
    expect(result?.bytes).toEqual(
      webp(vp8x(0x10, 512, 512), chunk("ALPH", [1, 2, 3]), vp8(512, 512)),
    );
    expect(text(result?.bytes ?? new Uint8Array())).not.toMatch(/GPS|xmpmeta|profile/);
  });

  it("drops anything after the RIFF container", () => {
    const clean = webp(vp8(512, 512));
    const appended = new Uint8Array([...clean, ...ascii("PK appended zip")]);
    expect(cleanPicture(appended)?.bytes).toEqual(clean);
  });

  it("refuses animations, missing frames and sizes that disagree", () => {
    expect(cleanPicture(webp(vp8x(0x02, 512, 512), chunk("ANIM", [0, 0, 0, 0, 0, 0])))).toBeNull();
    expect(cleanPicture(webp(chunk("EXIF", [1, 2])))).toBeNull();
    expect(cleanPicture(webp(vp8x(0, 512, 512), vp8(256, 256)))).toBeNull();
    expect(cleanPicture(webp(vp8(512, 512), vp8(512, 512)))).toBeNull();
  });

  it("refuses a chunk that runs past the end of the file", () => {
    const whole = webp(vp8(512, 512));
    expect(cleanPicture(whole.subarray(0, whole.length - 4))).toBeNull();
  });
});

describe("cleanPicture: other files", () => {
  it("refuses anything that is not a JPEG or a WebP", () => {
    expect(
      cleanPicture(new Uint8Array([0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBeNull();
    expect(cleanPicture(new Uint8Array(ascii("<svg xmlns=")))).toBeNull();
    expect(cleanPicture(new Uint8Array(0))).toBeNull();
  });
});

describe("cleanLogo", () => {
  const u32be = (value: number) => [...u32le(value)].reverse();
  const signature = [0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a];
  // The server never checks the checksum, and neither does anything else here.
  const part = (name: string, data: number[]) => [
    ...u32be(data.length),
    ...ascii(name),
    ...data,
    ...[1, 2, 3, 4],
  ];
  const header = (width: number, height: number) =>
    part("IHDR", [...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]);
  const pixels = part("IDAT", [9, 8, 7, 6]);
  const end = part("IEND", []);
  const png = (...parts: number[][]) => new Uint8Array([...signature, ...parts.flat()]);

  it("reads a PNG's size and drops everything that is not the picture", () => {
    const transparency = part("tRNS", [0, 1]);
    const dirty = png(
      header(960, 120),
      part("tEXt", ascii("Author\0Nova Lights")),
      part("eXIf", ascii("GPS 52.37N 4.89E")),
      part("iCCP", ascii("profile")),
      transparency,
      pixels,
      part("tIME", [1, 2, 3]),
      end,
      ascii("<script>appended</script>"),
    );
    expect(cleanLogo(dirty)).toEqual({
      format: "png",
      width: 960,
      height: 120,
      bytes: png(header(960, 120), transparency, pixels, end),
    });
  });

  it("refuses broken and animated PNGs", () => {
    for (const bad of [
      png(),
      png(header(96, 96)),
      png(header(96, 96), end),
      png(header(96, 96), pixels),
      png(pixels, header(96, 96), end),
      png(header(96, 96), header(96, 96), pixels, end),
      png(header(96, 96), part("acTL", [0, 0, 0, 2]), pixels, end),
      png(header(96, 96), pixels, end).subarray(0, 60),
      png([0xff, 0xff, 0xff, 0xff, ...ascii("IHDR")]),
    ]) {
      expect(cleanLogo(bad)).toBeNull();
    }
  });

  it("takes a see-through WebP, and no JPEG or SVG", () => {
    expect(cleanLogo(webp(vp8l(300, 100)))).toMatchObject({
      format: "webp",
      width: 300,
      height: 100,
    });
    expect(cleanLogo(jpeg(jfif, frame(300, 100), scan, eoi))).toBeNull();
    expect(
      cleanLogo(new Uint8Array(ascii("<svg xmlns='http://www.w3.org/2000/svg'/>"))),
    ).toBeNull();
  });

  it("keeps PNGs out of profile pictures", () => {
    expect(cleanPicture(png(header(512, 512), pixels, end))).toBeNull();
  });
});
