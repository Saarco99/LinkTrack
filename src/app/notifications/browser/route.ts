import { z } from "zod";
import { readBeaconBody } from "@/lib/beacon-body";
import { clientIpFrom } from "@/lib/client-ip";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findAccount } from "@/server/auth/session";
import { browserAddressSchema, ENDPOINT_MAX } from "@/server/domain/push-service";
import { browserVisited, endBrowser } from "@/server/services/phone-devices";

/*
 * Public: a browser with notifications says that somebody opened LinkTrack in
 * it, or signed out. It is also asked when the sign-in ran out, so what it has
 * is its address, which nobody else knows. That address ends its own
 * notifications and nothing else, and the answer names nobody.
 */

/** A browser says it at most every ten minutes, at each sign-in and with each press. */
const limiter = processState("notification-browser-limit", () =>
  createRateLimiter({ limit: 60, windowMs: 60_000 }),
);
const bodySchema = z.object({
  endpoint: browserAddressSchema.shape.endpoint,
  /** The address that takes its place, which ends at some companies. */
  renewed: browserAddressSchema.optional(),
});
type Body = z.infer<typeof bodySchema>;
const MAX_BYTES = 2 * ENDPOINT_MAX + 500;
const HEADERS = { "Cache-Control": "no-store" };
const answer = (status: number) => new Response(null, { status, headers: HEADERS });

async function withBody(
  request: Request,
  work: (body: Body) => Promise<Response>,
): Promise<Response> {
  if (!limiter.hit(clientIpFrom(request.headers) ?? "unknown").allowed) return answer(429);
  const body = bodySchema.safeParse(await readBeaconBody(request, MAX_BYTES));
  if (!body.success) return answer(400);
  try {
    return await work(body.data);
  } catch (error) {
    // The service leaves the address out of its errors.
    logger.error("a browser with notifications was not looked up", { error });
    return answer(500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return withBody(request, async ({ endpoint, renewed }) => {
    const account = await findAccount();
    const who = account && { userId: account.user.id, sessionId: account.sessionId };
    const visit = await browserVisited(endpoint, who, renewed);
    return Response.json({ visit, signedIn: who !== null }, { headers: HEADERS });
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return withBody(request, async ({ endpoint }) => {
    await endBrowser(endpoint);
    return answer(204);
  });
}
