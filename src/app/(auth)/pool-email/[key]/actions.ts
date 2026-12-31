"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { clientIpFrom } from "@/lib/client-ip";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { pgErrorCode } from "@/server/db/errors";
import { turnOffInboxEmail } from "@/server/services/pool-news";

export type EmailOffState = { status: "idle" } | { status: "done" } | { status: "error" };

/** As many as an opt-out from a promo gets (LISTEN_RATE_LIMITS). */
const limiter = processState("pool-email-limit", () =>
  createRateLimiter({ limit: 20, windowMs: 60_000 }),
);

/**
 * Public: the key from the email is all somebody has. It turns this one email
 * off and opens nothing. Every key gets "done", so the answer says nothing
 * about it. Server Actions reject posts from other sites, and an address that
 * posts far too often gets an error before the key is looked at.
 */
export async function turnOffEmailAction(key: string): Promise<EmailOffState> {
  if (!limiter.hit(clientIpFrom(await headers()) ?? "unknown").allowed) return { status: "error" };
  const offKey = z.uuid().safeParse(key);
  if (!offKey.success) return { status: "done" };
  try {
    await turnOffInboxEmail(offKey.data);
  } catch (error) {
    // The code only: a driver error carries the query's values.
    logger.error("turning off the pool's daily email failed", {
      code: pgErrorCode(error) ?? "unknown",
    });
    return { status: "error" };
  }
  return { status: "done" };
}
