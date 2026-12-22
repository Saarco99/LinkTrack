"use server";

import { z } from "zod";
import type { OptOutState } from "@/app/l/[token]/opt-out/actions";
import { logger } from "@/lib/logger";
import { pgErrorCode } from "@/server/db/errors";
import { optOutByCatalogToken } from "@/server/services/opt-out";

const tokenSchema = z.string().max(100);

/** Public, like the listening page's opt-out: every token gets "done". */
export async function confirmCatalogOptOutAction(token: string): Promise<OptOutState> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return { status: "done" };
  try {
    await optOutByCatalogToken(parsed.data);
  } catch (error) {
    // The code only: a driver error carries the query parameters.
    logger.error("opt-out from the catalog page failed", {
      component: "listen",
      code: pgErrorCode(error) ?? "unknown",
    });
    return { status: "error" };
  }
  return { status: "done" };
}
