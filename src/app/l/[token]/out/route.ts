import { env } from "@/lib/env";
import { recordReleaseClick } from "@/server/services/listening";

/** A session id, a flag and a number; anything bigger is not from our page. */
const MAX_BODY_BYTES = 1024;
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * A press on a store button of an "Out now" page, sent with sendBeacon as
 * the browser follows the plain link to the store. It only counts; the
 * answer is the same whether it did or not, and a closed link gets the
 * closed-link 404.
 */
export async function POST(request: Request, context: RouteContext<"/l/[token]/out">) {
  const { token } = await context.params;
  const origin = request.headers.get("origin");
  // Browsers send Origin with these POSTs; another site's page has no business here.
  if (origin !== null && origin !== new URL(env().APP_URL).origin) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
  const text = await request.text();
  let body: unknown = null;
  if (text.length > 0 && text.length <= MAX_BODY_BYTES) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  const result = await recordReleaseClick({ token, body, headers: request.headers });
  return new Response(null, { status: result === "unavailable" ? 404 : 204, headers: NO_STORE });
}
