import type { NextRequest } from "next/server";
import { streamCatalogArtwork } from "@/server/services/catalog-page";
import { TRACK_PARAM } from "@/server/services/listening";

/** A catalog track's artwork, served from this origin so no third party sees the visit. */
export async function GET(request: NextRequest, context: RouteContext<"/c/[token]/artwork">) {
  const { token } = await context.params;
  return streamCatalogArtwork({ token, track: request.nextUrl.searchParams.get(TRACK_PARAM) });
}
