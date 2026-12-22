import type { KeyObject } from "node:crypto";
import { publicKeyFromRaw } from "./token";

/**
 * The maintainer's public key (raw Ed25519, base64url). Its private half stays
 * off every server and out of this repository; only it signs real licences.
 */
export const PRODUCTION_PUBLIC_KEY = "llpsiQiD5IsBCO44-j_g1gBxXjqOMiwevKni39dGjb8";

/**
 * The test key (its private half is in tests/support/licence.ts). Accepted only
 * when APP_URL is localhost, like the *_FAKE_URL settings in src/lib/env.ts.
 */
export const TEST_PUBLIC_KEY = "iGIOj5uOIQ1SfvkHwmEfuVKTN1g4w3h134HeXJzwGf0";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * The keys a licence may be signed with on this copy. The test key counts only
 * on a copy whose web address is this machine, so nobody can use it to serve
 * other people.
 */
export function acceptedPublicKeys(appUrl: string): KeyObject[] {
  const keys = [publicKeyFromRaw(PRODUCTION_PUBLIC_KEY)];
  if (LOCAL_HOSTS.has(new URL(appUrl).hostname)) keys.push(publicKeyFromRaw(TEST_PUBLIC_KEY));
  return keys;
}
