import type { Logger } from "@/lib/logger";

export const POOL_CHART_QUEUE = "pool.chart";
/** The page says that the Top 10 is worked out every hour. */
export const POOL_CHART_SCHEDULE = "0 * * * *";

/** Repeating it changes nothing, so a late or second run does no harm. */
export async function runPoolChart(deps: {
  /** Also while the pool is off. */
  tidy: () => Promise<void>;
  /** Null while the pool is off. */
  workOut: () => Promise<number | null>;
  /** For "For you", once a day. Null when today's are there already. */
  workOutFeed: () => Promise<number | null>;
  logger: Logger;
}): Promise<{ tracks: number | null }> {
  try {
    await deps.tidy();
    const tracks = await deps.workOut();
    if (tracks !== null) deps.logger.info("pool chart worked out", { tracks });
    return { tracks };
  } finally {
    // The feed does not wait for what went wrong before.
    const inFeed = await deps.workOutFeed();
    if (inFeed !== null) deps.logger.info("pool feed totals worked out", { tracks: inFeed });
  }
}
