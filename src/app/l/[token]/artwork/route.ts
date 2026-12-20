import type { NextRequest } from "next/server";
import { TRACK_PARAM } from "@/server/services/listening";
import { streamArtwork } from "@/server/services/listening-media";

/** The track's artwork, served from this origin so no third party sees the visit. */
export async function GET(request: NextRequest, context: RouteContext<"/l/[token]/artwork">) {
  const { token } = await context.params;
  return streamArtwork({ token, track: request.nextUrl.searchParams.get(TRACK_PARAM) });
}
