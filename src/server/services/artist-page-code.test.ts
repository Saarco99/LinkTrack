import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { readQr } from "@tests/support/read-qr";
import { pageCode } from "./artist-page-code";

const ADDRESSES = [
  "https://linktrack.app/@dj1",
  "https://linktrack.app/@nova-lights-4827",
  // The longest a page can have, on a long address of a site.
  `https://linktrack.example.com/@${"n".repeat(30)}`,
];

describe.each(ADDRESSES)("the code for %s", (address) => {
  it.each(["png", "svg"] as const)("leads there as %s", async (format) => {
    const { text, edge } = await readQr(await pageCode(address, format));
    expect(text).toBe(address);
    // The white edge that a camera needs to find the code.
    expect(edge).toBeGreaterThanOrEqual(4);
  });

  it("is large, and black on white", async () => {
    const png = sharp(await pageCode(address, "png"));
    const { width, height, format } = await png.metadata();
    expect(format).toBe("png");
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(2000);
    const { channels } = await png.stats();
    expect([channels[0]?.min, channels[0]?.max]).toEqual([0, 255]);
  });
});
