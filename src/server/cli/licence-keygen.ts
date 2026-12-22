import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { logger } from "@/lib/logger";
import { KEYGEN_USAGE, parseKeygenArgs } from "./licence-args";

// The maintainer's tool: makes the key pair that signs licences (ADR 0005).
// Usage: `pnpm licence:keygen --out <folder outside the repository>`. It never
// reads .env. The private key file is readable by its owner only; the public
// key is printed, to paste into src/server/licence/keys.ts.

const log = logger.child({ component: "licence-keygen" });

function main() {
  const parsed = parseKeygenArgs(process.argv.slice(2), process.cwd());
  if (!parsed.ok) {
    log.error("invalid arguments", { issues: parsed.issues, usage: KEYGEN_USAGE });
    process.exitCode = 1;
    return;
  }
  const { out } = parsed.args;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicRaw = publicKey.export({ format: "jwk" }).x;
  mkdirSync(out, { recursive: true, mode: 0o700 });
  // "wx": an existing key is never overwritten, which would orphan every licence it signed.
  writeFileSync(
    path.join(out, "private-key.pem"),
    privateKey.export({ type: "pkcs8", format: "pem" }),
    {
      flag: "wx",
      mode: 0o600,
    },
  );
  writeFileSync(path.join(out, "public-key.txt"), `${publicRaw}\n`, { flag: "wx", mode: 0o644 });
  process.stdout.write(
    [
      `Private key saved in ${path.join(out, "private-key.pem")} (only you can read it).`,
      "Keep a copy in a safe place and never put it on a server or in the repository.",
      `Public key, for PRODUCTION_PUBLIC_KEY in src/server/licence/keys.ts: ${publicRaw}`,
      "",
    ].join("\n"),
  );
}

try {
  main();
} catch (error) {
  log.error("licence keygen failed", {
    code: error instanceof Error && "code" in error ? String(error.code) : undefined,
  });
  process.exitCode = 1;
}
