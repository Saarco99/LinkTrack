import type { NextRequest } from "next/server";
import { wantsStreamCopy, wantsStreamLink } from "@/server/domain/stream-copy";
import { TRACK_PARAM } from "@/server/services/listening";
import { streamAudio } from "@/server/services/listening-media";

/**
 * The audio of the link's track, or of one track of its release (`track`): the MP3 of an upload, or Dropbox audio proxied with
 * Range support so the Dropbox link never reaches the browser (ADR-0003,
 * decision 1). An uploaded WAV, FLAC or AIFF itself is never sent. Closed links, and links whose plays are used up, answer 404.
 */
export async function GET(request: NextRequest, context: RouteContext<"/l/[token]/audio">) {
  const { token } = await context.params;
  return streamAudio({
    token,
    track: request.nextUrl.searchParams.get(TRACK_PARAM),
    range: request.headers.get("range"),
    signedSessionId: request.nextUrl.searchParams.get("s"),
    copyWanted: wantsStreamCopy(request.nextUrl.searchParams),
    linkWanted: wantsStreamLink(request.nextUrl.searchParams),
    headers: request.headers,
    signal: request.signal,
  });
}
