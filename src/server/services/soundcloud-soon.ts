import "server-only";
import { after } from "next/server";
import { logger } from "@/lib/logger";
import { runNextSoundCloudCheck } from "./soundcloud-check";
import { soundCloudClient } from "./soundcloud-connect";

const log = logger.child({ component: "soundcloud-check" });

/**
 * Starts a queued check in this web process once the answer is sent, so the
 * artist need not wait for the worker's next minute. When another check is
 * running, the worker takes this one later.
 */
export function runSoundCloudCheckSoon(checkId?: string): void {
  const client = soundCloudClient();
  if (client === null) return;
  after(async () => {
    try {
      await runNextSoundCloudCheck({ client, checkId });
    } catch (error) {
      log.error("soundcloud check failed", { error });
    }
  });
}
