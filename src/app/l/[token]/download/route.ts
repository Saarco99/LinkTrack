import type { NextRequest } from "next/server";
import { notPreparedResponse, unavailableResponse } from "@/server/services/listening-media";
import { startDownload, TRACK_PARAM } from "@/server/services/listening";

/**
 * Logs the download, then redirects to a short-lived URL for the file
 * (CLAUDE.md §10). Downloads are off unless the link allows them.
 */
export async function GET(request: NextRequest, context: RouteContext<"/l/[token]/download">) {
  const { token } = await context.params;
  const query = request.nextUrl.searchParams;
  const started = await startDownload({
    token,
    track: query.get(TRACK_PARAM),
    signedSessionId: query.get("s"),
    headers: request.headers,
  });
  if (!started.ok) {
    return started.reason === "not_prepared"
      ? notPreparedResponse(`/l/${token}/download/retry`, { range: null, headers: request.headers })
      : unavailableResponse();
  }
  return new Response(null, {
    status: 303,
    headers: { Location: started.location, "Cache-Control": "no-store" },
  });
}
