import { EnvError, env } from "@/lib/env";
import { logger } from "@/lib/logger";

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
