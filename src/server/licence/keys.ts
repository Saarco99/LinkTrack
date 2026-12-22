import type { KeyObject } from "node:crypto";
import { publicKeyFromRaw } from "./token";

/**
 * The maintainer's public key (raw Ed25519, base64url). Its private half stays
 * off every server and out of this repository; only it signs real licences.
 */
export const PRODUCTION_PUBLIC_KEY = "llpsiQiD5IsBCO44-j_g1gBxXjqOMiwevKni39dGjb8";

/**
 * The test key (its private half is in tests/support/licence.ts). Accepted only
 * by a build made for the tests, on a copy whose APP_URL is this machine.
 */
export const TEST_PUBLIC_KEY = "iGIOj5uOIQ1SfvkHwmEfuVKTN1g4w3h134HeXJzwGf0";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Whether this build was made for the test suites. The address alone is not
 * enough: a copy can keep APP_URL=http://localhost behind a proxy and serve
 * other people, and any setting read when the app starts is one a self-hoster
 * can set. So the flag is fixed when the code is built: next.config.ts inlines
 * LINKTRACK_TEST_BUILD from `next build` (the e2e harness sets it, the
 * Dockerfile and a plain `pnpm build` do not), and scripts/build-worker.mjs
 * inlines it empty into the worker and the commands. Setting it when starting
 * a built copy changes nothing. Only code run from source (Vitest, tsx,
 * `next dev`) reads it at run time.
 */
export function isTestBuild(): boolean {
  return process.env.LINKTRACK_TEST_BUILD === "1";
}

/**
 * The keys a licence may be signed with on this copy: the test key counts only
 * in a test build whose web address is this machine, so nobody can use it to
 * serve other people by changing a setting.
 */
export function acceptedPublicKeys(
  appUrl: string,
  { testBuild = isTestBuild() }: { testBuild?: boolean } = {},
): KeyObject[] {
  const keys = [publicKeyFromRaw(PRODUCTION_PUBLIC_KEY)];
  if (testBuild && LOCAL_HOSTS.has(new URL(appUrl).hostname)) {
    keys.push(publicKeyFromRaw(TEST_PUBLIC_KEY));
  }
  return keys;
}
