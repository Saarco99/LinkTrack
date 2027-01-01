import { findArtistPageCard } from "@/server/services/artist-page-card";

/** The picture that a chat shows with the address of the page, while the page is on. */
export async function GET(_request: Request, context: RouteContext<"/artist-page/[address]/card">) {
  const { address } = await context.params;
  const card = await findArtistPageCard(address);
  if (!card) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(card), {
    headers: {
      "Content-Type": "image/jpeg",
      // Asked for again each time, so that it is gone with the page.
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      // Made for other sites and apps to show.
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
