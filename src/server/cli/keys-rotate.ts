import { EnvError } from "@/lib/env";
import { logger } from "@/lib/logger";
import { closeDb } from "@/server/db/client";
import { rotateEncryptionKey } from "@/server/services/key-rotation";

// Usage: set the new key as ENCRYPTION_KEY and the old one as
// ENCRYPTION_KEY_PREVIOUS, then run `pnpm keys:rotate` (or, in Docker,
// `docker compose run --rm migrate node dist/keys-rotate.cjs`). See SECURITY.md.

const log = logger.child({ component: "keys-rotate" });

async function main() {
  const report = await rotateEncryptionKey();
  log.info("encryption key rotation finished", {
    keyId: report.keyId,
    ...report.total,
    workspaces: report.byWorkspace.size,
  });
  if (report.total.failed > 0) {
    const { unknown_key = 0, malformed = 0, authentication_failed = 0 } = report.failures;
    const hints = [
      ...(unknown_key > 0
        ? [
            "unknown_key: add the key they were written with to ENCRYPTION_KEY_PREVIOUS and run again",
          ]
        : []),
      ...(malformed + authentication_failed > 0
        ? [
            "malformed or authentication_failed: the stored values are damaged; restore them from a backup",
          ]
        : []),
    ];
    log.error("some values could not be re-encrypted and were left as they are", {
      failures: report.failures,
      hints,
    });
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    if (error instanceof EnvError) log.error("invalid environment", { issues: error.issues });
    else log.error("encryption key rotation failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
