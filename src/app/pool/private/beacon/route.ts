import { readBeaconBody } from "@/lib/beacon-body";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findPrivatePools } from "@/server/auth/session";
import { recordPrivateBeacon } from "@/server/services/private-pool-sound";

/** One every 10 seconds for a track that plays, and a few more when somebody looks around. */
const limiter = processState("private-pool-beacon-limit", () =>
  createRateLimiter({ limit: 120, windowMs: 60_000 }),
);

/** What somebody heard in a private pool. Always the same empty answer. */
export async function POST(request: Request) {
  const person = await findPrivatePools();
  if (person && limiter.hit(person.user.id).allowed) {
    const body = await readBeaconBody(request);
    if (body !== undefined) await recordPrivateBeacon({ userId: person.user.id, body });
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
