import { createHmac } from "node:crypto";
import { keyring, type Keyring, type MasterKey } from "./keyring";

/** What a blind index is computed for. Each purpose has its own derived key. */
export type IndexPurpose = "suppression" | "account-email";

/** Not a key id, which is eight characters of base64url. */
const STABLE_INDEX_PREFIX = "stable.";

function compute(key: MasterKey, purpose: IndexPurpose, value: string): string {
  const mac = createHmac("sha256", key.derive(`linktrack/v1/index/${purpose}`))
    .update(value, "utf8")
    .digest("base64url");
  return `${key.id}.${mac}`;
}

/**
 * Deterministic HMAC of a normalized value, so an encrypted column can be
 * matched without decrypting it. Prefixed with the key id for rotation.
 */
export function blindIndex(
  purpose: IndexPurpose,
  value: string,
  ring: Keyring = keyring(),
): string {
  return compute(ring.current, purpose, value);
}

/**
 * The index under every key in the ring. Lookups match any of them, so rows not
 * yet rotated are still found while `pnpm keys:rotate` runs.
 */
export function blindIndexCandidates(
  purpose: IndexPurpose,
  value: string,
  ring: Keyring = keyring(),
): string[] {
  return ring.all.map((key) => compute(key, purpose, value));
}

export function indexUsesCurrentKey(index: string, ring: Keyring = keyring()): boolean {
  return index.startsWith(`${ring.current.id}.`);
}

/**
 * The same kind of one-way index under a random key that never changes, for a
 * value that is not kept in any form: `blindIndex` could not be recomputed for
 * it after a rotation of ENCRYPTION_KEY. Never equal to a `blindIndex`, which
 * starts with a key id.
 */
export function stableIndex(key: Buffer, value: string): string {
  return `${STABLE_INDEX_PREFIX}${createHmac("sha256", key).update(value, "utf8").digest("base64url")}`;
}
