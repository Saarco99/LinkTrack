import { env } from "@/lib/env";
import { acceptBeacon } from "@/server/services/listening";

/** A batch is a few milestones and a number; anything bigger is not from our page. */
const MAX_BEACON_BYTES = 2048;

/**
 * Always the same empty answer: whether a beacon counted (or the token is
 * valid) is never revealed, and the page has nothing to do with the reply.
 */
function done(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/**
 * First-party listening beacons (ADR-0002). The page posts small JSON
 * batches as text/plain, with fetch while open and sendBeacon on pagehide.
 */
export async function POST(request: Request, context: RouteContext<"/l/[token]/beacon">) {
  const { token } = await context.params;
  const origin = request.headers.get("origin");
  // Browsers send Origin with these POSTs; another site's page has no business here.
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
  await acceptBeacon({ token, body, headers: request.headers });
  return done();
}
