import { createPrivateKey } from "node:crypto";
import { signLicence, type LicencePayload } from "../../src/server/licence/token";

/**
 * The TEST signing key. It is public on purpose: the app accepts its public
 * key (TEST_PUBLIC_KEY in src/server/licence/keys.ts) only in a build made for
 * the tests whose APP_URL is localhost, so a licence signed with it is good for
 * tests and nothing else.
 */
export const TEST_PRIVATE_KEY = createPrivateKey(
  [
    "-----BEGIN PRIVATE KEY-----",
    "MC4CAQAwBQYDK2VwBCIEIIW8psFOYSP2MU4beoMwnmCvqNT/7JmO09lKYm9pkTgK",
    "-----END PRIVATE KEY-----",
  ].join("\n"),
);

/** A hosted-site licence for a copy on localhost: many accounts and plans. */
export function testLicence(overrides: Partial<LicencePayload> = {}): string {
  return signLicence(
    {
      v: 1,
      licensee: "LinkTrack tests",
      host: "localhost",
      issuedAt: "2026-12-22",
      expiresAt: null,
      maxAccounts: null,
      features: ["accounts", "plans"],
      ...overrides,
    },
    TEST_PRIVATE_KEY,
  );
}
