import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findInbox } from "@/server/auth/session";
import { countNew } from "@/server/services/pool-news";

/** A browser asks four times a minute, and once more when somebody comes back: enough for many devices. */
const limiter = processState("pool-count-limit", () =>
  createRateLimiter({ limit: 60, windowMs: 60_000 }),
);

/** How much is new in the inbox, for the number on a page that stays open. */
export async function GET(): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const owner = await findInbox();
  if (!owner) return new Response(null, { status: 401, headers });
  if (!limiter.hit(owner.user.id).allowed) return new Response(null, { status: 429, headers });
  const count = await countNew({ userId: owner.user.id, workspaceId: owner.workspaceId });
  return Response.json(count, { headers });
}
