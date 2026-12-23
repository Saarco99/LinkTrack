import { env, EnvError } from "@/lib/env";
import { logger } from "@/lib/logger";
import { closeDb } from "@/server/db/client";
import { seedDevelopmentDatabase, type DevSeedFailure } from "@/server/services/dev-seed";

// Fills an empty development database with a fictional artist, tracks,
// contacts and one campaign part way through. Usage: `pnpm db:seed`. A
// contributor tool: it is not in the Docker image and refuses in production.

const log = logger.child({ component: "db-seed" });

const FAILURES: Record<DevSeedFailure, string> = {
  production: "the seed never runs with NODE_ENV=production",
  not_local:
    "the seed is only for a database on this computer: APP_URL must be on localhost, 127.0.0.1 or ::1",
  not_empty:
    "the database already has an account; the seed only fills an empty one (recreate the database and run pnpm db:migrate first)",
  signup_closed:
    "OWNER_EMAIL names another address, so the seed account may not sign up; unset it for this run",
};

async function main() {
  const result = await seedDevelopmentDatabase();
  if (!result.ok) {
    log.error(FAILURES[result.error], { code: result.error });
    process.exitCode = 1;
    return;
  }

  // Written straight to stdout, never through the logger, so the password
  // appears exactly once and in no log pipeline.
  const { summary } = result;
  const lines = [
    "The development database is filled with fictional data.",
    "",
    `Sign in at ${new URL("/sign-in", env().APP_URL).toString()} with:`,
    `  Email:    ${summary.email}`,
    `  Password: ${summary.password}`,
    "",
    `${summary.tracks} tracks, ${summary.contacts} contacts, one campaign: ${summary.messages.draft} drafts, ${summary.messages.approved} approved, ${summary.messages.sent} sent, ${summary.visits} listening visits.`,
    "Nothing was sent. The email account points at the dev Mailpit (localhost:1025).",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

main()
  .catch((error: unknown) => {
    if (error instanceof EnvError) log.error("invalid environment", { issues: error.issues });
    else log.error("seed failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
