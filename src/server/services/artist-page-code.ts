import "server-only";
import sharp from "sharp";
import { encode, renderSVG } from "uqr";

export const CODE_FORMATS = ["png", "svg"] as const;
export type CodeFormat = (typeof CODE_FORMATS)[number];

/** Pixels from side to side, or a few more: sharp on a poster, and still a small file. */
const PNG_SIZE = 2000;
/** Up to 15 % of the code may be dirty or torn. The standard asks for an edge of four white squares. */
const CODE = { ecc: "M", boostEcc: false, border: 4 } as const;

/** A QR code for flyers, black on white. */
export async function pageCode(url: string, format: CodeFormat): Promise<Buffer> {
  // Whole pixels for every square, so that no edge is grey.
  const pixelSize = Math.ceil(PNG_SIZE / encode(url, CODE).size);
  const svg = Buffer.from(
    // Programs for print would show thin white lines between the squares.
    renderSVG(url, { ...CODE, pixelSize }).replace("<path ", '<path shape-rendering="crispEdges" '),
  );
  return format === "svg" ? svg : sharp(svg).greyscale().png().toBuffer();
}
