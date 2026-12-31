import type { NextRequest } from "next/server";
import { wantsStreamCopy, wantsStreamLink } from "@/server/domain/stream-copy";
import { streamCatalogAudio } from "@/server/services/catalog-page";
import { TRACK_PARAM } from "@/server/services/listening";

/**
 * One catalog track's audio, proxied like the listening page's so the source
 * link never reaches the browser. A closed catalog answers 404.
 */
export async function GET(request: NextRequest, context: RouteContext<"/c/[token]/audio">) {
  const { token } = await context.params;
  return streamCatalogAudio({
    token,
    track: request.nextUrl.searchParams.get(TRACK_PARAM),
    range: request.headers.get("range"),
    copyWanted: wantsStreamCopy(request.nextUrl.searchParams),
    linkWanted: wantsStreamLink(request.nextUrl.searchParams),
    signal: request.signal,
  });
}
