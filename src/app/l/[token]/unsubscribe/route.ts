import { logger } from "@/lib/logger";
import { pgErrorCode } from "@/server/db/errors";
import { optOutByListenToken } from "@/server/services/opt-out";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * RFC 8058 one-click unsubscribe, named in every email's `List-Unsubscribe`
 * header. The recipient's mail provider POSTs here when they click its
 * "Unsubscribe" button, without cookies or any other context.
 *
 * Every token gets the same empty 200, whether unknown, expired, revoked or
 * belonging to an erased contact, so the route reveals nothing about it. The
 * body is not checked: RFC 8058 puts the trust in the hard-to-forge URL, and
 * providers differ in the content type they send. No redirect either: RFC
 * 8058 forbids one, because redirected POSTs often turn into GETs.
 */
export async function POST(_request: Request, { params }: RouteContext<"/l/[token]/unsubscribe">) {
  const { token } = await params;
  try {
    await optOutByListenToken(token, "unsubscribe_link");
  } catch (error) {
    // The code only: a driver error carries the query parameters.
    logger.error("one-click unsubscribe failed", {
      component: "listen",
      code: pgErrorCode(error) ?? "unknown",
    });
    return new Response(null, { status: 500, headers: NO_STORE });
  }
  return new Response(null, { status: 200, headers: NO_STORE });
}

/**
 * Mail clients without one-click open the same URL in a browser. A GET never
 * opts out, because link scanners fetch every URL in a message; it leads to
 * the confirmation page instead.
 */
export async function GET(_request: Request, { params }: RouteContext<"/l/[token]/unsubscribe">) {
  const { token } = await params;
  return new Response(null, {
    status: 303,
    headers: { Location: `/l/${encodeURIComponent(token)}/opt-out`, ...NO_STORE },
  });
}
