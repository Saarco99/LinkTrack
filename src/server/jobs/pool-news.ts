import type { Logger } from "@/lib/logger";

export const POOL_NEWS_QUEUE = "pool.news";
/** Ten minutes after the Top 10, which it reads. */
export const POOL_NEWS_SCHEDULE = "10 * * * *";

export interface PoolNewsRun {
  oldChats: number;
  /** Null while the track pool is off. */
  notifications: number | null;
  emails: number;
}

/**
 * Looks after the inboxes of the pool. A second run adds nothing: a
 * notification is there once, and an email goes out once a day at most. The
 * emails are about messages, so they go out also when there are no notifications,
 * or none could be made; then the run fails after them.
 */
export async function runPoolNews(deps: {
  /** Also while the pool is off. */
  tidy: () => Promise<number>;
  make: () => Promise<number | null>;
  /** None while nobody has a pool: people in a private one write messages, too. */
  email: () => Promise<number>;
  logger: Logger;
}): Promise<PoolNewsRun> {
  const oldChats = await deps.tidy();
  let notifications: number | null = null;
  let failure: { error: unknown } | null = null;
  try {
    notifications = await deps.make();
  } catch (error) {
    failure = { error };
    // The error of a query names its values.
    deps.logger.error("pool notifications failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  const emails = await deps.email();
  const result = { oldChats, notifications, emails };
  deps.logger.info("pool inboxes looked after", { ...result });
  if (failure) throw failure.error;
  return result;
}
