import type { NextRequest } from "next/server";
import { startCatalogDownload } from "@/server/services/catalog-page";
import { TRACK_PARAM } from "@/server/services/listening";
import { notPreparedResponse, unavailableResponse } from "@/server/services/listening-media";

/**
 * Logs the download, then redirects to a short-lived URL for the file
 * (CLAUDE.md §10). Each track's own setting decides whether it downloads.
 */
export async function GET(request: NextRequest, context: RouteContext<"/c/[token]/download">) {
  const { token } = await context.params;
  const query = request.nextUrl.searchParams;
  const started = await startCatalogDownload({
    token,
    track: query.get(TRACK_PARAM),
    signedSessionId: query.get("s"),
    headers: request.headers,
  });
  if (!started.ok) {
    return started.reason === "not_prepared"
      ? notPreparedResponse(`/c/${token}/download/retry`, { range: null, headers: request.headers })
      : unavailableResponse();
  }
  return new Response(null, {
    status: 303,
    headers: { Location: started.location, "Cache-Control": "no-store" },
  });
}
