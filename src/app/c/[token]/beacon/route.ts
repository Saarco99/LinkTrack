import { env } from "@/lib/env";
import { acceptCatalogBeacon } from "@/server/services/catalog-page";

/** A batch is a few milestones and a number; anything bigger is not from our page. */
const MAX_BEACON_BYTES = 2048;

/** Always the same empty answer, like the listening page's beacons. */
function done(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/** First-party catalog beacons, the same small batches the listening page sends. */
export async function POST(request: Request, context: RouteContext<"/c/[token]/beacon">) {
  const { token } = await context.params;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(env().APP_URL).origin) return done();
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length <= 0 || length > MAX_BEACON_BYTES) return done();

  const text = await request.text();
  if (text.length > MAX_BEACON_BYTES) return done();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return done();
  }
  await acceptCatalogBeacon({ token, body, headers: request.headers });
  return done();
}
