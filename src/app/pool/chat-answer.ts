import { createHash } from "node:crypto";
import { etagMatches } from "@/lib/etag";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import type { ChatView } from "@/server/services/pool-chats";

/** An open chat asks every 5 seconds: enough for several windows. */
const limiter = processState("pool-chat-limit", () =>
  createRateLimiter({ limit: 120, windowMs: 60_000 }),
);

const NO_STORE = { "Cache-Control": "no-store" };
const empty = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { ...NO_STORE, ...headers } });

/**
 * A chat for the page that asks for new messages. A chat of others, one that
 * does not exist and a broken address get the same answer. Nothing new is a
 * few bytes.
 */
export async function chatAnswer(
  request: Request,
  userId: string | null,
  read: () => Promise<ChatView | null>,
): Promise<Response> {
  if (userId === null) return empty(401);
  const limit = limiter.hit(userId);
  if (!limit.allowed) return empty(429, { "Retry-After": String(limit.retryAfterSeconds) });
  const chat = await read();
  if (!chat) return empty(404);
  const body = JSON.stringify(chat);
  const etag = `"${createHash("sha256").update(body).digest("base64url")}"`;
  if (etagMatches(request.headers.get("if-none-match"), etag)) return empty(304, { ETag: etag });
  return new Response(body, {
    headers: {
      ...NO_STORE,
      ETag: etag,
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
