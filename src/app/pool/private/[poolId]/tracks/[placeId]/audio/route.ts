import { z } from "zod";
import { findPrivatePools } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamPrivateTrack } from "@/server/services/private-pool-sound";

const address = z.object({ poolId: z.uuid(), placeId: z.uuid(), version: z.string() });

/**
 * One piece of a track in a private pool. The address holds the pool, the
 * track's place in it and the version of the file (`?v=`), and opens nothing by
 * itself: who may hear it is asked for every piece.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/pool/private/[poolId]/tracks/[placeId]/audio">,
) {
  const person = await findPrivatePools();
  const version = new URL(request.url).searchParams.get("v");
  const asked = address.safeParse({ ...(await context.params), version });
  if (!person || !asked.success) return unavailableResponse();
  return streamPrivateTrack({
    userId: person.user.id,
    ...asked.data,
    range: request.headers.get("range"),
    signal: request.signal,
  });
}
