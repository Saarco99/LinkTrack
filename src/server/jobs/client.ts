import "server-only";
import { PgBoss } from "pg-boss";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { getPool } from "@/server/db/client";

const log = logger.child({ component: "job-queue" });

/**
 * The web app's way into the worker's queue: it sends jobs and reads them,
 * and leaves maintenance, schedules and the queue's tables to the worker.
 * Its statements go through the app's own connections.
 */
export function jobQueue(): Promise<PgBoss> {
  const state = processState<{ started: Promise<PgBoss> | null }>("job-queue", () => ({
    started: null,
  }));
  state.started ??= (async () => {
    const boss = new PgBoss({
      db: { executeSql: (text, values) => getPool().query(text, values) },
      supervise: false,
      schedule: false,
      migrate: false,
      registerInstance: false,
      openTelemetry: { enabled: false },
    });
    boss.on("error", (error: unknown) => log.error("queue error", { error }));
    try {
      return await boss.start();
    } catch (error) {
      // Before the worker has first started there are no queue tables; ask again next time.
      state.started = null;
      throw error;
    }
  })();
  return state.started;
}
