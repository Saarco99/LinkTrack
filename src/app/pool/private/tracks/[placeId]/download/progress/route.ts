import { findPrivatePools } from "@/server/auth/session";
import { readCopyProgress } from "@/server/services/listener-copies";

/** How far somebody's own copy is, for the page that waits for it. Null says nothing about the track. */
export async function GET(
  _request: Request,
  context: RouteContext<"/pool/private/tracks/[placeId]/download/progress">,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const person = await findPrivatePools();
  if (!person) return new Response(null, { status: 401, headers });
  const { placeId } = await context.params;
  return Response.json(readCopyProgress(person.user.id, placeId), { headers });
}
