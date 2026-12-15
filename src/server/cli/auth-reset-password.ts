import { EnvError } from "@/lib/env";
import { logger } from "@/lib/logger";
import { closeDb } from "@/server/db/client";
import {
  resetPassword,
  type PasswordResetFailure,
  type TwoFactorOutcome,
} from "@/server/services/password-reset";
import { parseResetPasswordArgs, RESET_PASSWORD_USAGE } from "./auth-reset-password-args";

// Account recovery for owners with shell access: the instance has no mail
// sender for reset links (ADR-0003). Usage: `pnpm auth:reset-password <email>
// [--disable-two-factor]`, or in Docker `docker compose run --rm migrate node
// dist/auth-reset-password.cjs <email>`.

const log = logger.child({ component: "auth-reset-password" });

const FAILURES: Record<PasswordResetFailure, string> = {
  user_not_found: "no account uses this email address",
  ambiguous_email:
    "several accounts use this email address in different letter case; fix the user table first",
  no_password_account: "this account has no password sign-in to reset",
};

const TWO_FACTOR_NOTES: Record<TwoFactorOutcome, string | undefined> = {
  kept: "Two-factor authentication is still on: have your authenticator app or a backup code ready. If you lost both, run this command again with --disable-two-factor.",
  disabled:
    "Two-factor authentication is now off. Turn it on again under Security after you sign in.",
  not_enabled: undefined,
};

async function main() {
  const parsed = parseResetPasswordArgs(process.argv.slice(2));
  if (!parsed.ok) {
    log.error("invalid arguments", { issues: parsed.issues, usage: RESET_PASSWORD_USAGE });
    process.exitCode = 1;
    return;
  }

  const result = await resetPassword(parsed.args);
  if (!result.ok) {
    log.error(FAILURES[result.code], { code: result.code });
    process.exitCode = 1;
    return;
  }

  // Written straight to stdout, never through the logger, so the password
  // appears exactly once and in no log pipeline.
  const note = TWO_FACTOR_NOTES[result.twoFactor];
  const lines = [
    "The password was reset. New password (shown only this once):",
    "",
    result.password,
    "",
    "Sign in with it and keep it in your password manager. LinkTrack has no screen to change it yet.",
    `Signed out ${result.sessionsRevoked} session(s).`,
    ...(note ? [note] : []),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

main()
  .catch((error: unknown) => {
    if (error instanceof EnvError) log.error("invalid environment", { issues: error.issues });
    else log.error("password reset failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
