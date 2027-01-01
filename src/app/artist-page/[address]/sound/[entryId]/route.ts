import type { NextRequest } from "next/server";
import { clientIpFrom } from "@/lib/client-ip";
import { streamPageSound } from "@/server/services/artist-page-sound";

/** The short of a track, from this server, and only while the page plays it. */
export async function GET(
  request: NextRequest,
  context: RouteContext<"/artist-page/[address]/sound/[entryId]">,
) {
  const { address, entryId } = await context.params;
  return streamPageSound({
    address,
    entryId,
    version: request.nextUrl.searchParams.get("v") ?? "",
    ip: clientIpFrom(request.headers),
    range: request.headers.get("range"),
    signal: request.signal,
  });
}
