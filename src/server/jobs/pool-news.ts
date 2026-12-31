import type { Logger } from "@/lib/logger";

export const POOL_NEWS_QUEUE = "pool.news";
/** Ten minutes after the Top 10, which it reads. */
export const POOL_NEWS_SCHEDULE = "10 * * * *";

export interface PoolNewsRun {
  oldChats: number;
  /** Null while the pool is off. */
  notifications: number | null;
  emails: number;
}

/**
 * Looks after the inboxes of the pool. A second run adds nothing: a
 * notification is there once, and an email goes out once a day at most.
 */
export async function runPoolNews(deps: {
  /** Also while the pool is off. */
  tidy: () => Promise<number>;
  make: () => Promise<number | null>;
  email: () => Promise<number>;
  logger: Logger;
}): Promise<PoolNewsRun> {
  const oldChats = await deps.tidy();
  const notifications = await deps.make();
  const emails = notifications === null ? 0 : await deps.email();
  const result = { oldChats, notifications, emails };
  deps.logger.info("pool inboxes looked after", { ...result });
  return result;
}
