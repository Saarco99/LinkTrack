import { readBeaconBody } from "@/lib/beacon-body";
import { acceptBeacon } from "@/server/services/listening";

/**
 * First-party listening beacons (ADR-0002). The page posts small JSON
 * batches as text/plain, with fetch while open and sendBeacon on pagehide.
 *
 * Always the same empty answer: whether a beacon counted (or the token is
 * valid) is never revealed, and the page has nothing to do with the reply.
 */
export async function POST(request: Request, context: RouteContext<"/l/[token]/beacon">) {
  const { token } = await context.params;
  const body = await readBeaconBody(request);
  if (body !== undefined) await acceptBeacon({ token, body, headers: request.headers });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
