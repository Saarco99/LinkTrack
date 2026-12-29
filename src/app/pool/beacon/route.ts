import { readBeaconBody } from "@/lib/beacon-body";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findPoolListener } from "@/server/auth/session";
import { recordPoolBeacon } from "@/server/services/pool-results";

/** One every 10 seconds for a track that plays, and a few more when somebody looks around. */
const limiter = processState("pool-beacon-limit", () =>
  createRateLimiter({ limit: 120, windowMs: 60_000 }),
);

/** What a signed-in listener heard in the pool. Always the same empty answer. */
export async function POST(request: Request) {
  const listener = await findPoolListener();
  if (listener && limiter.hit(listener.user.id).allowed) {
    const body = await readBeaconBody(request);
    if (body !== undefined) await recordPoolBeacon({ userId: listener.user.id, body });
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
