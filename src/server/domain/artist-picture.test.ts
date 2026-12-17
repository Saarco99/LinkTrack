import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  artistInitials,
  artistPicturePath,
  isPictureId,
  pictureLimits,
  sniffPictureFormat,
} from "./artist-picture";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string" ? [...value].map((char) => char.charCodeAt(0)) : [value],
    ),
  );

describe("sniffPictureFormat", () => {
  it("recognises WebP and JPEG by their first bytes", () => {
    expect(sniffPictureFormat(bytes("RIFF", 0, 0, 0, 0, "WEBP", "VP8 "))).toBe("webp");
    expect(sniffPictureFormat(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
  });

  it("refuses anything else, whatever its name or type", () => {
    // PNG, GIF and SVG are never stored: the browser always re-encodes.
    expect(sniffPictureFormat(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))).toBeNull();
    expect(sniffPictureFormat(bytes("GIF89a"))).toBeNull();
    expect(sniffPictureFormat(bytes("<svg xmlns="))).toBeNull();
    expect(sniffPictureFormat(bytes("RIFF", 0, 0, 0, 0, "WAVE"))).toBeNull();
    expect(sniffPictureFormat(bytes("%PDF-1.7"))).toBeNull();
  });

  it("refuses files too short to tell", () => {
    expect(sniffPictureFormat(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffPictureFormat(bytes("RIFF", 0, 0, 0, 0, "WEB"))).toBeNull();
    expect(sniffPictureFormat(new Uint8Array(0))).toBeNull();
  });
});

describe("pictureLimits", () => {
  it("allows 1 MB, far more than a 512 px square needs", () => {
    expect(pictureLimits.maxBytes).toBe(1024 * 1024);
    expect(pictureLimits.sizePx).toBe(512);
  });
});

describe("isPictureId", () => {
  it("accepts 128 random bits in base64url only", () => {
    expect(isPictureId(randomBytes(16).toString("base64url"))).toBe(true);
    expect(isPictureId("short")).toBe(false);
    expect(isPictureId("../../../../etc/passwd/xx")).toBe(false);
    expect(isPictureId("00000000-0000-4000-8000-000000000000")).toBe(false);
  });

  it("is the last part of the picture's path", () => {
    const id = randomBytes(16).toString("base64url");
    expect(artistPicturePath(id)).toBe(`/artist-picture/${id}`);
  });
});

describe("artistInitials", () => {
  it("takes the first letter of the first and last words", () => {
    expect(artistInitials("Nova Lights")).toBe("NL");
    expect(artistInitials("dj avery quinn")).toBe("DQ");
    expect(artistInitials("Mira-Sol")).toBe("MS");
  });

  it("uses one letter for a one-word name", () => {
    expect(artistInitials("nova")).toBe("N");
    expect(artistInitials("  Kestrel  ")).toBe("K");
  });

  it("skips leading symbols and keeps letters from any script", () => {
    expect(artistInitials("@nova (live)")).toBe("NL");
    expect(artistInitials("Ömer Çelik")).toBe("ÖÇ");
    expect(artistInitials("נובה אור")).toBe("נא");
    expect(artistInitials("𝒜lpha")).toBe("𝒜");
  });

  it("falls back to a question mark when there is nothing to show", () => {
    expect(artistInitials("")).toBe("?");
    expect(artistInitials("   ")).toBe("?");
    expect(artistInitials("!!!")).toBe("?");
  });
});
