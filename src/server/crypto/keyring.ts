import { hkdfSync } from "node:crypto";
import { env } from "@/lib/env";

const HKDF_SALT = "linktrack";
const KEY_ID_INFO = "linktrack/v1/key-id";
const KEY_ID_BYTES = 6;

/**
 * A master key from the environment. Purpose-specific sub-keys are derived with
 * HKDF-SHA256, so one leaked sub-key does not open data kept for another purpose.
 */
export class MasterKey {
  /** Public, one-way fingerprint stored with each value to pick the key on read. */
  readonly id: string;
  readonly #material: Buffer;
  readonly #derived = new Map<string, Buffer>();

  constructor(base64: string) {
    const material = Buffer.from(base64, "base64");
    if (material.length !== 32) throw new Error("encryption keys must be 32 bytes");
    this.#material = material;
    this.id = Buffer.from(
      hkdfSync("sha256", material, HKDF_SALT, KEY_ID_INFO, KEY_ID_BYTES),
    ).toString("base64url");
  }

  derive(info: string): Buffer {
    let key = this.#derived.get(info);
    if (!key) {
      key = Buffer.from(hkdfSync("sha256", this.#material, HKDF_SALT, info, 32));
      this.#derived.set(info, key);
    }
    return key;
  }
}

export interface Keyring {
  /** Encrypts and indexes everything new. */
  readonly current: MasterKey;
  /** Current key first, then previous keys still accepted for reading. */
  readonly all: readonly MasterKey[];
  byId(id: string): MasterKey | undefined;
}

export function createKeyring(current: string, previous: readonly string[] = []): Keyring {
  const currentKey = new MasterKey(current);
  const byId = new Map<string, MasterKey>([[currentKey.id, currentKey]]);
  for (const encoded of previous) {
    const key = new MasterKey(encoded);
    if (!byId.has(key.id)) byId.set(key.id, key);
  }
  return {
    current: currentKey,
    all: [...byId.values()],
    byId: (id) => byId.get(id),
  };
}

let cached: Keyring | undefined;

export function keyring(): Keyring {
  const { ENCRYPTION_KEY, ENCRYPTION_KEY_PREVIOUS } = env();
  cached ??= createKeyring(ENCRYPTION_KEY, ENCRYPTION_KEY_PREVIOUS);
  return cached;
}
