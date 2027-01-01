import type { Logger } from "@/lib/logger";

export const PHONE_NEWS_QUEUE = "phone.news";
/** Every minute: the right moment is why somebody turned them on. */
export const PHONE_NEWS_SCHEDULE = "* * * * *";
/**
 * One run at a time. It begins with nobody new after 45 seconds, and a company
 * has 10 to answer (services), so one that takes this long is stuck.
 */
export const PHONE_NEWS_QUEUE_OPTIONS = { policy: "stately", expireInSeconds: 120 } as const;

/** Tells people on their phones what is new. A second run at once sends nothing twice. */
export async function runPhoneNews(deps: {
  send: () => Promise<{ people: number; sent: number }>;
  logger: Logger;
}): Promise<void> {
  try {
    const { people, sent } = await deps.send();
    if (sent > 0) deps.logger.info("phone notifications sent", { people, sent });
  } catch (error) {
    // The error of a query names its values, and pg-boss keeps what a job throws.
    const kind = error instanceof Error ? error.name : "unknown";
    deps.logger.error("phone notifications failed", { error: kind });
    throw new Error(`phone notifications failed (${kind})`);
  }
}
