import { EnvError, env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { startMarkedCopyCleanUp } from "@/server/services/marked-copies-clean-up";

try {
  env();
} catch (error) {
  // Stop before serving traffic: a half-configured instance could send
  // listening links with the wrong base URL or store secrets unencrypted.
  logger.error("invalid environment, refusing to start", {
    issues: error instanceof EnvError ? error.issues : [String(error)],
  });
  process.exit(1);
}

// Marked copies live in the uploads folder, which only the web app can reach,
// so it clears them itself instead of the worker.
startMarkedCopyCleanUp();
