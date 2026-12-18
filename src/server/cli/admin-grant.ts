import { EnvError } from "@/lib/env";
import { logger } from "@/lib/logger";
import { closeDb } from "@/server/db/client";
import { grantAdmin } from "@/server/services/admin-users";
import { ADMIN_GRANT_USAGE, parseAdminGrantArgs } from "./admin-grant-args";

// Grants the platform admin role from the server only. Usage:
// `pnpm admin:grant <email> [--revoke]`, or in Docker
// `docker compose run --rm migrate node dist/admin-grant.cjs <email>`.

const log = logger.child({ component: "admin-grant" });

const FAILURES = {
  user_not_found: "no account uses this email address",
  ambiguous_email:
    "several accounts use this email address in different letter case; fix the user table first",
} as const;

async function main() {
  const parsed = parseAdminGrantArgs(process.argv.slice(2));
  if (!parsed.ok) {
    log.error("invalid arguments", { issues: parsed.issues, usage: ADMIN_GRANT_USAGE });
    process.exitCode = 1;
    return;
  }

  const result = await grantAdmin(parsed.args);
  if (!result.ok) {
    log.error(FAILURES[result.code], { code: result.code });
    process.exitCode = 1;
    return;
  }

  const line = parsed.args.revoke
    ? result.changed
      ? "The account is no longer an admin."
      : "Nothing changed: the account was not an admin."
    : result.changed
      ? "The account is now an admin. The admin area opens at /admin once two-step sign-in is on for it."
      : "Nothing changed: the account is already an admin.";
  process.stdout.write(`${line}\n`);
}

main()
  .catch((error: unknown) => {
    if (error instanceof EnvError) log.error("invalid environment", { issues: error.issues });
    else log.error("admin grant failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
