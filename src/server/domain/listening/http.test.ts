import { describe, expect, it } from "vitest";
import {
  attachmentDisposition,
  fileNameFromUrl,
  isFirstByteRequest,
  resolveByteRange,
  singleByteRange,
} from "./http";

describe("singleByteRange", () => {
  it("passes single ranges through", () => {
    expect(singleByteRange("bytes=0-")).toBe("bytes=0-");
    expect(singleByteRange("bytes=100-199")).toBe("bytes=100-199");
    expect(singleByteRange(" bytes=-500 ")).toBe("bytes=-500");
  });

  it("drops what it does not understand", () => {
    for (const header of [null, "", "bytes=-", "bytes=0-1,5-9", "items=0-1", "bytes=9-1"]) {
      expect(singleByteRange(header)).toBeNull();
    }
  });
});

describe("isFirstByteRequest", () => {
  it("is true for whole-file requests and ranges from the start", () => {
    expect(isFirstByteRequest(null)).toBe(true);
    expect(isFirstByteRequest("bytes=0-")).toBe(true);
    expect(isFirstByteRequest("bytes=0-1023")).toBe(true);
    expect(isFirstByteRequest("bytes=1024-")).toBe(false);
    expect(isFirstByteRequest("bytes=-500")).toBe(false);
  });
});

describe("fileNameFromUrl", () => {
  it("decodes the last segment and keeps the query out", () => {
    expect(
      fileNameFromUrl("https://www.dropbox.com/scl/fi/abc/Night%20Drive%20(Extended).wav?rlkey=k"),
    ).toBe("Night Drive (Extended).wav");
  });

  it("removes characters that are unsafe in file names", () => {
    expect(fileNameFromUrl("https://example.com/a/%22evil%22%0A.wav")).toBe("evil.wav");
    expect(fileNameFromUrl("https://example.com/")).toBeNull();
    expect(fileNameFromUrl("https://example.com/%E0%A4%A")).toBeNull();
  });
});

describe("attachmentDisposition", () => {
  it("gives an ASCII fallback and the exact UTF-8 name", () => {
    expect(attachmentDisposition("Café Nuit.wav")).toBe(
      `attachment; filename="Caf_ Nuit.wav"; filename*=UTF-8''Caf%C3%A9%20Nuit.wav`,
    );
    expect(attachmentDisposition("Night Drive (Dub).wav")).toBe(
      `attachment; filename="Night Drive (Dub).wav"; filename*=UTF-8''Night%20Drive%20%28Dub%29.wav`,
    );
  });
});

describe("resolveByteRange", () => {
  it("serves the whole file without a usable range", () => {
    expect(resolveByteRange(null, 100)).toBeNull();
    expect(resolveByteRange("bytes=0-1,5-9", 100)).toBeNull();
  });

  it("clamps open and long ranges to the file", () => {
    expect(resolveByteRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(resolveByteRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(resolveByteRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
    expect(resolveByteRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(resolveByteRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
  });

  it("refuses ranges past the end", () => {
    expect(resolveByteRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(resolveByteRange("bytes=-0", 100)).toBe("unsatisfiable");
  });
});
