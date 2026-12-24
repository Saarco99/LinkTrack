import { describe, expect, it } from "vitest";
import {
  markedFileName,
  markedFormatFor,
  marksFrom,
  SHORT_MARK_BITS,
  shortMarkOf,
  shortMarksFrom,
  sniffLeakFormat,
} from "./marking";

describe("markedFormatFor", () => {
  it("keeps WAV as WAV and MP3 as MP3", () => {
    expect(markedFormatFor("Night Drive (Extended).wav")).toBe("wav");
    expect(markedFormatFor("NIGHT DRIVE.WAV")).toBe("wav");
    expect(markedFormatFor("night-drive.mp3")).toBe("mp3");
  });

  it("sends other lossless files as WAV and other small files as MP3", () => {
    for (const name of ["a.flac", "a.aif", "a.aiff"]) expect(markedFormatFor(name)).toBe("wav");
    for (const name of ["a.ogg", "a.opus"]) expect(markedFormatFor(name)).toBe("mp3");
  });

  it("calls archives, AAC and unknown names unmarkable", () => {
    for (const name of ["stems.zip", "a.m4a", "a.aac", "a.rar", "track", "wav", ".wav", ""]) {
      expect(markedFormatFor(name), name).toBeNull();
    }
  });
});

describe("markedFileName", () => {
  it("changes the ending only when the format changed", () => {
    expect(markedFileName("Night Drive.wav", "wav")).toBe("Night Drive.wav");
    expect(markedFileName("Night Drive v1.2.flac", "wav")).toBe("Night Drive v1.2.wav");
    expect(markedFileName("Night Drive.MP3", "mp3")).toBe("Night Drive.MP3");
  });
});

const REAL = "0123456789abcdef0011223344556677";

describe("marksFrom", () => {
  it("reads every pattern once, whatever its score", () => {
    const answer = {
      length: "1:00",
      matches: [
        { key: "key", pos: "0:00", bits: REAL, quality: 1.44, type: "CLIP-B", speed: 1 },
        { key: "key", pos: "0:05", bits: REAL, quality: 1.437, type: "A", speed: 1 },
        { key: "key", pos: "0:00", bits: "EB3A0ABF87752F4263A48C97BB1DA54E", quality: 0.18 },
      ],
    };
    expect(marksFrom(answer)).toEqual([REAL, "eb3a0abf87752f4263a48c97bb1da54e"]);
  });

  it("gives nothing for an answer without patterns, and null for one it cannot read", () => {
    expect(marksFrom({ length: "0:02", matches: [] })).toEqual([]);
    expect(marksFrom({})).toBeNull();
    expect(marksFrom(null)).toBeNull();
    expect(marksFrom("pattern")).toBeNull();
    expect(marksFrom({ matches: [{ bits: 5 }] })).toBeNull();
  });

  it("leaves out patterns that are not a 128-bit mark", () => {
    expect(marksFrom({ matches: [{ bits: "abcd" }, { bits: REAL }] })).toEqual([REAL]);
  });
});

describe("short marks", () => {
  it("are five hex digits made from any random number, never all zeros", () => {
    expect(shortMarkOf(0x4c1d9)).toBe("4c1d9");
    expect(shortMarkOf(10)).toBe("0000a");
    expect(shortMarkOf(2 ** SHORT_MARK_BITS - 1)).toBe("fffff");
    expect(shortMarkOf(0)).toBe("00001");
  });

  it("are read from the answer like long ones, and never mixed with them", () => {
    const answer = { matches: [{ bits: "4C1D9" }, { bits: "4c1d9" }, { bits: REAL }] };
    expect(shortMarksFrom(answer)).toEqual(["4c1d9"]);
    expect(marksFrom(answer)).toEqual([REAL]);
    expect(shortMarksFrom({ matches: [] })).toEqual([]);
    expect(shortMarksFrom("pattern")).toBeNull();
  });
});

describe("sniffLeakFormat", () => {
  const bytes = (text: string) => new TextEncoder().encode(text.padEnd(12, "\0"));
  it("knows WAV, MP3, FLAC and OGG by their first bytes", () => {
    expect(sniffLeakFormat(bytes("RIFF0000WAVE"))).toBe("wav");
    expect(sniffLeakFormat(bytes("ID3"))).toBe("mp3");
    expect(sniffLeakFormat(bytes("fLaC"))).toBe("flac");
    expect(sniffLeakFormat(bytes("FORM0000AIFF"))).toBe("aiff");
    expect(sniffLeakFormat(bytes("FORM0000AIFC"))).toBe("aiff");
    expect(sniffLeakFormat(bytes("OggS"))).toBe("ogg");
  });

  it("refuses everything else", () => {
    expect(sniffLeakFormat(bytes("%PDF-1.7"))).toBeNull();
    expect(sniffLeakFormat(bytes("PK"))).toBeNull();
    expect(sniffLeakFormat(new Uint8Array(0))).toBeNull();
  });
});
