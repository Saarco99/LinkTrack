import { headers } from "next/headers";
import { NONCE_HEADER } from "@/lib/listen-security";
import { lookCss, lookOf, type SavedLook } from "@/server/domain/listening-look";
import { backdropLookOf, styleCss } from "@/server/domain/listening-style";

/**
 * The artist's colours and heading font for the whole page. Recipient pages
 * allow no inline style without this response's nonce, so the proxy passes it
 * along. The rule holds nothing but colours that `lookCss` checked, a font
 * from a fixed list and a checked number. With a picture behind the page
 * (`withBackdrop`), words on the page get shades that stay readable over it.
 */
export async function LookStyle({
  look,
  withBackdrop = false,
}: {
  look: SavedLook | null;
  withBackdrop?: boolean;
}) {
  if (!look) return null;
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const backdrop = withBackdrop && look.style.backdrop.kind !== "plain";
  const { palette, tint } = backdrop
    ? backdropLookOf(look)
    : { palette: lookOf(look).palette, tint: null };
  return (
    <style nonce={nonce}>
      {lookCss(palette) + styleCss({ font: look.style.font, tint })}
    </style>
  );
}
