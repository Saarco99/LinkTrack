"use server";

import { z } from "zod";
import { logger } from "@/lib/logger";
import { pgErrorCode } from "@/server/db/errors";
import { optOutByListenToken } from "@/server/services/opt-out";

export type OptOutState = { status: "idle" } | { status: "done" } | { status: "error" };

const tokenSchema = z.string().max(100);

/**
 * Public: the listening token is the recipient's only credential. Every
 * token gets "done", so the answer reveals nothing about it. Server Actions
 * reject cross-origin posts, so another site cannot opt a visitor out.
 */
export async function confirmOptOutAction(token: string): Promise<OptOutState> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return { status: "done" };
  try {
    await optOutByListenToken(parsed.data, "listening_page");
  } catch (error) {
    // The code only: a driver error carries the query parameters.
    logger.error("opt-out from the listening page failed", {
      component: "listen",
      code: pgErrorCode(error) ?? "unknown",
    });
    return { status: "error" };
  }
  return { status: "done" };
}
