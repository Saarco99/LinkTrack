import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { keyring, type Keyring } from "./keyring";

/** What a value is encrypted for. Each purpose has its own derived key. */
// `oauth-state` protects the short-lived "Connect Gmail" and "Connect SoundCloud" cookies; it is never stored,
// so key rotation has nothing to re-encrypt for it.
// `catalog-token` keeps a contact's catalog token, so every email can carry the same address.
export type EncryptionPurpose =
  | "credentials"
  | "asset-url"
  | "suppression"
  | "watermark-key"
  | "billing"
  | "oauth-state"
  | "catalog-token"
  | "erased-address-key"
  | "push-key";

const FORMAT_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export type DecryptionFailure = "malformed" | "unknown_key" | "authentication_failed";

/** Carries the reason only: never the value, so it is safe to log. */
export class DecryptionError extends Error {
  constructor(readonly reason: DecryptionFailure) {
    super(`decryption failed: ${reason}`);
    this.name = "DecryptionError";
  }
}

const subKeyInfo = (purpose: EncryptionPurpose) => `linktrack/v1/encrypt/${purpose}`;

function associatedData(keyId: string, purpose: EncryptionPurpose): Buffer {
  return Buffer.from(`${FORMAT_VERSION}.${keyId}.${purpose}`, "utf8");
}

/**
 * AES-256-GCM with a random 96-bit IV, stored as `v1.<keyId>.<iv>.<ciphertext+tag>`
 * (base64url). The key id says which key to read it with after a rotation.
 */
export function encrypt(
  purpose: EncryptionPurpose,
  plaintext: string,
  ring: Keyring = keyring(),
): string {
  const keyId = ring.current.id;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", ring.current.derive(subKeyInfo(purpose)), iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(associatedData(keyId, purpose));
  const sealed = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return [FORMAT_VERSION, keyId, iv.toString("base64url"), sealed.toString("base64url")].join(".");
}

export function decrypt(
  purpose: EncryptionPurpose,
  value: string,
  ring: Keyring = keyring(),
): string {
  const parts = value.split(".");
  const [version, keyId, ivPart, sealedPart] = parts;
  if (
    parts.length !== 4 ||
    version !== FORMAT_VERSION ||
    !keyId ||
    !ivPart ||
    !sealedPart ||
    !BASE64URL.test(ivPart) ||
    !BASE64URL.test(sealedPart)
  ) {
    throw new DecryptionError("malformed");
  }
  const iv = Buffer.from(ivPart, "base64url");
  const sealed = Buffer.from(sealedPart, "base64url");
  if (iv.length !== IV_BYTES || sealed.length < TAG_BYTES) throw new DecryptionError("malformed");

  const key = ring.byId(keyId)?.derive(subKeyInfo(purpose));
  if (!key) throw new DecryptionError("unknown_key");

  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(associatedData(keyId, purpose));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  try {
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new DecryptionError("authentication_failed");
  }
}

/** Every value encrypted under the current key starts with this. */
export function currentKeyPrefix(ring: Keyring = keyring()): string {
  return `${FORMAT_VERSION}.${ring.current.id}.`;
}

/** True when the value needs no rotation. */
export function usesCurrentKey(value: string, ring: Keyring = keyring()): boolean {
  return value.startsWith(currentKeyPrefix(ring));
}
