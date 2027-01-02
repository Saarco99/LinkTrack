import { findPoolListener } from "@/server/auth/session";
import { readCopyProgress } from "@/server/services/listener-copies";

/** How far the listener's own copy is, for the page that waits for it. Null says nothing about the track. */
export async function GET(
  _request: Request,
  context: RouteContext<"/pool/tracks/[entryId]/download/progress">,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const listener = await findPoolListener();
  if (!listener) return new Response(null, { status: 401, headers });
  const { entryId } = await context.params;
  return Response.json(readCopyProgress(listener.user.id, entryId), { headers });
}
