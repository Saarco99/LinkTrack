import type { NextRequest } from "next/server";
import { wantsStreamCopy } from "@/server/domain/stream-copy";
import { streamAudio } from "@/server/services/listening-media";

/**
 * The track's audio: an uploaded file, or Dropbox audio proxied with Range
 * support so the Dropbox link never reaches the browser (ADR-0003, decision
 * 1). An uploaded WAV plays from its lighter MP3 copy when the page asked for
 * it. Closed links, and links whose plays are used up, answer 404.
 */
export async function GET(request: NextRequest, context: RouteContext<"/l/[token]/audio">) {
  const { token } = await context.params;
  return streamAudio({
    token,
    range: request.headers.get("range"),
    signedSessionId: request.nextUrl.searchParams.get("s"),
    copyWanted: wantsStreamCopy(request.nextUrl.searchParams),
    headers: request.headers,
    signal: request.signal,
  });
}
