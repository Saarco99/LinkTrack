import { readBeaconBody } from "@/lib/beacon-body";
import { acceptCatalogBeacon } from "@/server/services/catalog-page";

/**
 * First-party catalog beacons, the same small batches the listening page
 * sends, with the same empty answer to everything.
 */
export async function POST(request: Request, context: RouteContext<"/c/[token]/beacon">) {
  const { token } = await context.params;
  const body = await readBeaconBody(request);
  if (body !== undefined) await acceptCatalogBeacon({ token, body, headers: request.headers });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
