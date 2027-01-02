import { z } from "zod";
import { findPrivatePools } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamPrivateArtwork } from "@/server/services/private-pool-sound";

const address = z.object({ poolId: z.uuid(), placeId: z.uuid() });

/** The artwork, from this origin: a listener's browser never contacts another host. */
export async function GET(
  _request: Request,
  context: RouteContext<"/pool/private/[poolId]/tracks/[placeId]/artwork">,
) {
  const person = await findPrivatePools();
  const asked = address.safeParse(await context.params);
  if (!person || !asked.success) return unavailableResponse();
  return streamPrivateArtwork({ userId: person.user.id, ...asked.data });
}
