import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findMember } from "@/server/auth/session";
import { getHomeState } from "@/server/repositories/home";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import type { HomeState } from "../follow-home";

/** A browser asks four times a minute, and once more when somebody comes back: enough for many devices. */
const limiter = processState("home-state-limit", () =>
  createRateLimiter({ limit: 60, windowMs: 60_000 }),
);

/** Whether Home is still as it was, for a page that stays open. */
export async function GET(): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const member = await findMember();
  if (!member) return new Response(null, { status: 401, headers });
  if (!limiter.hit(member.user.id).allowed) return new Response(null, { status: 429, headers });
  const { workspaceId } = member.membership;
  const now = new Date();
  const state = await getHomeState(workspaceId, await getWorkspaceTimeZone(workspaceId), now);
  return Response.json({ state, at: now.getTime() } satisfies HomeState, { headers });
}
