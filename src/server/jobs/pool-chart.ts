import type { Logger } from "@/lib/logger";

export const POOL_CHART_QUEUE = "pool.chart";
/** The page says that the Top 10 is worked out every hour. */
export const POOL_CHART_SCHEDULE = "0 * * * *";

/** Repeating it changes nothing, so a late or second run does no harm. */
export async function runPoolChart(deps: {
  workOut: () => Promise<number>;
  logger: Logger;
}): Promise<{ tracks: number }> {
  const result = { tracks: await deps.workOut() };
  deps.logger.info("pool chart worked out", result);
  return result;
}
