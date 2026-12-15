import { z } from "zod";
import type { Logger } from "@/lib/logger";

export const HEALTH_QUEUE = "system.health";
// Every 5 minutes: frequent enough to show the worker is alive, cheap enough to ignore.
export const HEALTH_SCHEDULE = "*/5 * * * *";

export const healthJobData = z.object({
  trigger: z.enum(["startup", "schedule"]).default("schedule"),
});
export type HealthJobData = z.input<typeof healthJobData>;

export interface HealthCheckDeps {
  pingDatabase: () => Promise<void>;
  now: () => number;
  logger: Logger;
}

export interface HealthCheckResult {
  ok: true;
  trigger: "startup" | "schedule";
  databaseLatencyMs: number;
}

/** Proves the worker can reach Postgres. Throws (and pg-boss retries) when it cannot. */
export async function runHealthCheck(
  data: unknown,
  deps: HealthCheckDeps,
): Promise<HealthCheckResult> {
  const { trigger } = healthJobData.parse(data ?? {});
  const started = deps.now();
  await deps.pingDatabase();
  const result: HealthCheckResult = {
    ok: true,
    trigger,
    databaseLatencyMs: deps.now() - started,
  };
  deps.logger.info("worker health check passed", { ...result });
  return result;
}
