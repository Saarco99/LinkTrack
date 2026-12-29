import { z } from "zod";
import { findPoolListener } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamPoolArtwork } from "@/server/services/pool";

/** The artwork, from this origin: a listener's browser never contacts another host. */
export async function GET(
  _request: Request,
  context: RouteContext<"/pool/tracks/[entryId]/artwork">,
) {
  const listener = await findPoolListener();
  const entryId = z.uuid().safeParse((await context.params).entryId);
  if (!listener || !entryId.success) return unavailableResponse();
  return streamPoolArtwork(entryId.data, listener.user.id);
}
