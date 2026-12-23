import { PgBoss } from "pg-boss";
import { LEAK_CHECK_QUEUE, type LeakCheckJobData } from "@/server/jobs/leak-checks";
import { E2E_DATABASE_URL } from "../config";

/**
 * A check of this workspace that no worker takes yet, as if the worker were
 * busy, and a way to make the queue give it up, as it does for a check whose
 * worker stopped halfway.
 */
export async function seedWaitingLeakCheck(
  workspaceId: string,
  fileName: string,
): Promise<{ giveUp: () => Promise<void> }> {
  const boss = await new PgBoss({
    connectionString: E2E_DATABASE_URL,
    supervise: false,
    schedule: false,
    migrate: false,
    registerInstance: false,
  }).start();
  const data: LeakCheckJobData = { workspaceId, fileName, uploaded: true };
  const id = await boss.send(LEAK_CHECK_QUEUE, data, {
    singletonKey: workspaceId,
    startAfter: new Date(Date.now() + 60 * 60 * 1000),
  });
  if (id === null) throw new Error("the workspace already has a check");
  return {
    giveUp: async () => {
      try {
        await boss.fail(LEAK_CHECK_QUEUE, id, { message: "the worker stopped" });
      } finally {
        await boss.stop({ graceful: false });
      }
    },
  };
}
