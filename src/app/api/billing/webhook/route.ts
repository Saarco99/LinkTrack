import { clientIpFrom } from "@/lib/client-ip";
import { createRateLimiter } from "@/lib/rate-limit";
import { readBody } from "@/lib/read-body";
import { receiveBillingWebhook, type WebhookOutcome } from "@/server/services/billing";

/** Far above what a payment company sends, and enough to stop a flood of guesses. */
const limiter = createRateLimiter({ limit: 600, windowMs: 60_000 });
/** Messages are a few KB. */
const BODY_MAX_BYTES = 256 * 1024;

const STATUS: Record<WebhookOutcome, number> = {
  processed: 202,
  duplicate: 202,
  stale: 202,
  ignored: 202,
  not_signed: 403,
  // An error answer, so the company keeps it and lists it as failed.
  unreadable: 422,
  off: 404,
};

const answer = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The payment company reports payments and plan changes here. It has no
 * session: its signature over the exact body is what proves who it is.
 */
export async function POST(request: Request) {
  if (!limiter.hit(clientIpFrom(request.headers) ?? "unknown").allowed) return answer(429);
  const body = await readBody(request, BODY_MAX_BYTES);
  if (body === null) return answer(413);
  const outcome = await receiveBillingWebhook(body, {
    id: request.headers.get("webhook-id"),
    timestamp: request.headers.get("webhook-timestamp"),
    signature: request.headers.get("webhook-signature"),
  });
  return answer(STATUS[outcome]);
}
