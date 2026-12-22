import { EnvError, env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { allowSlowUploads } from "@/lib/request-timeout";
import { logLicenceAtStartup } from "@/server/services/licence";
import { startMarkedCopyCleanUp } from "@/server/services/marked-copies-clean-up";
import { startServerAlertChecks } from "@/server/services/server-alerts";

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

logLicenceAtStartup();

// The web app makes the marked copies, so it also clears them.
startMarkedCopyCleanUp();

// Before the first request: a large file from a slow connection takes long.
allowSlowUploads();

// Here and not in the worker, which cannot report that it stopped itself.
startServerAlertChecks();
