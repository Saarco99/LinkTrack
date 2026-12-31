import { z } from "zod";
import { findPoolListener } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamPoolAudio } from "@/server/services/pool-sound";

const fileVersion = z.union([z.uuid(), z.string().regex(/^(cut-\d{1,5}|upload)-[0-9a-f]{8}$/)]);

/**
 * One piece of the short of a track in the pool (`?clip=`), or of the whole
 * track (`?full=`). The address holds only the entry's id and the file's
 * version: the session, the listener and the entry's time are checked for
 * every piece.
 */
export async function GET(request: Request, context: RouteContext<"/pool/tracks/[entryId]/audio">) {
  const listener = await findPoolListener();
  const entryId = z.uuid().safeParse((await context.params).entryId);
  const { searchParams } = new URL(request.url);
  const clip = searchParams.get("clip");
  const version = fileVersion.safeParse(clip ?? searchParams.get("full"));
  if (!listener || !entryId.success || !version.success) return unavailableResponse();
  return streamPoolAudio({
    entryId: entryId.data,
    userId: listener.user.id,
    part: clip === null ? "full" : "short",
    version: version.data,
    range: request.headers.get("range"),
    signal: request.signal,
  });
}
