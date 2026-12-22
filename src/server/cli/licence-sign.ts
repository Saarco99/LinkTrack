import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { logger } from "@/lib/logger";
import { signLicence } from "@/server/licence/token";
import { parseSignArgs, SIGN_USAGE } from "./licence-args";

// The maintainer's tool: signs a licence with the private key from
// `pnpm licence:keygen` and prints the token for LINKTRACK_LICENCE (ADR 0005).
// Usage: see SIGN_USAGE. It never reads .env, and logs neither key nor token.

const log = logger.child({ component: "licence-sign" });

function main() {
  const parsed = parseSignArgs(process.argv.slice(2), new Date().toISOString().slice(0, 10));
  if (!parsed.ok) {
    log.error("invalid arguments", { issues: parsed.issues, usage: SIGN_USAGE });
    process.exitCode = 1;
    return;
  }
  const privateKey = createPrivateKey(readFileSync(parsed.args.key));
  process.stdout.write(`${signLicence(parsed.args.payload, privateKey)}\n`);
}

try {
  main();
} catch (error) {
  // Only the error code: a message could quote the key file.
  log.error("licence signing failed", {
    code: error instanceof Error && "code" in error ? String(error.code) : undefined,
  });
  process.exitCode = 1;
}
