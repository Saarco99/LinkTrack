import { z } from "zod";
import { findPoolListener } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamPoolAudio } from "@/server/services/pool-sound";

/**
 * One piece of a track in the pool, or of its short (`?clip=`). The address
 * holds only the entry's id and the part's version: the session, the listener
 * and the entry's time are checked for every piece.
 */
export async function GET(request: Request, context: RouteContext<"/pool/tracks/[entryId]/audio">) {
  const listener = await findPoolListener();
  const entryId = z.uuid().safeParse((await context.params).entryId);
  const clip = z
    .union([z.uuid(), z.string().regex(/^cut-\d{1,5}-[0-9a-f]{8}$/)])
    .nullable()
    .safeParse(new URL(request.url).searchParams.get("clip"));
  if (!listener || !entryId.success || !clip.success) return unavailableResponse();
  return streamPoolAudio({
    entryId: entryId.data,
    userId: listener.user.id,
    clipVersion: clip.data,
    range: request.headers.get("range"),
    signal: request.signal,
  });
}
